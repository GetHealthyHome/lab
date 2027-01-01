// Every five minutes (pg_cron): copies newly found tool pictures into our own storage, then sends any email that's due.
import { dueEmails, type LabData } from "../_shared/emails.ts";
import { imageType, json, MAX_PHOTO, rest, rpc, savePhoto } from "../_shared/lab.ts";

const APP_URL = Deno.env.get("LAB_APP_URL")?.trim();
const FROM = Deno.env.get("LAB_EMAIL_FROM")?.trim() || "Lab Toolbox <lab@mail.gethealthyhome.com>";

/** Only public websites: never this server's own network, by name or after a redirect. */
function publicUrl(u: string): URL {
  const url = new URL(u);
  if (url.protocol !== "https:" || url.port || !/^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i.test(url.hostname) ||
      /\.(internal|local|localhost)$/i.test(url.hostname)) throw new Error("Not a public web address");
  return url;
}

async function download(address: string): Promise<Uint8Array> {
  let url = publicUrl(address);
  for (let hop = 0; hop < 4; hop++) {
    const r = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(15000), headers: { Accept: "image/jpeg,image/png,image/webp" } });
    const next = r.headers.get("location");
    if (r.status >= 300 && r.status < 400 && next) {
      await r.body?.cancel();
      url = publicUrl(new URL(next, url).href);
      continue;
    }
    if (!r.ok || !r.body) throw new Error(`The website answered ${r.status}`);
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const c of r.body) {
      size += c.length;
      if (size > MAX_PHOTO) throw new Error("The picture is over 5 MB");
      chunks.push(c);
    }
    return new Uint8Array(await new Blob(chunks as BlobPart[]).arrayBuffer());
  }
  throw new Error("Too many redirects");
}

async function copyPhotos(): Promise<number> {
  const rows = await rest<{ asset_id: string; photo_source_url: string }[]>(
    "lab_tools?select=asset_id,photo_source_url&photo_source_url=not.is.null&photo_error=is.null&order=created_at&limit=10");
  let copied = 0;
  for (const t of rows) {
    const where = `lab_tools?asset_id=eq.${encodeURIComponent(t.asset_id)}&photo_source_url=eq.${encodeURIComponent(t.photo_source_url)}`;
    try {
      const bytes = await download(t.photo_source_url);
      const type = imageType(bytes);
      if (!type) throw new Error("That address isn't a JPEG, PNG or WebP picture");
      const path = `tools/${crypto.randomUUID()}.${type === "image/jpeg" ? "jpg" : type.slice(6)}`;
      await savePhoto(path, bytes, type);
      await rest(where, { method: "PATCH", body: JSON.stringify({ photo_path: path, photo_source_url: null }) });
      copied++;
    } catch (e) { // shown on the tool, and not tried again until someone changes it
      await rest(where, { method: "PATCH", body: JSON.stringify({ photo_error: (e as Error).message.slice(0, 200) }) });
    }
  }
  return copied;
}

async function sendEmails(): Promise<number> {
  const settings = Object.fromEntries((await rest<{ key: string; value: string }[]>("lab_settings?select=key,value")).map((s) => [s.key, s.value]));
  if (settings.emails_on !== "yes") return 0;
  const key = Deno.env.get("RESEND_API_KEY")?.trim();
  if (!key) throw new Error("Email is switched on but RESEND_API_KEY is missing");
  if (!APP_URL) throw new Error("Email is switched on but LAB_APP_URL is missing");
  const [tools, alerts, people, used, kiosks, sent] = await Promise.all([
    rest<LabData["tools"]>("lab_v_tools?select=asset_id,name,holder,holder_id,txn_id,out_since,due_at,overdue,state&state=in.(out,quarantined,missing)"),
    rest<LabData["alerts"]>("lab_alerts?select=alert_id,type,status,opened,asset_id,last_person_id,details&status=in.(open,acknowledged)"),
    rest<LabData["people"]>("lab_people?select=person_id,name"),
    rest<{ ts: string }[]>("lab_transactions?select=ts&order=ts.desc&limit=1"),
    rest<{ last_sync: string }[]>("lab_kiosks?select=last_sync&last_sync=not.is.null&order=last_sync.desc&limit=1"),
    rest<{ key: string }[]>(`lab_emails?select=key&order=sent_at.desc&limit=1000`),
  ]);
  let n = 0;
  const data = { tools, alerts, people, settings, last_used: used[0]?.ts ?? null, last_sync: kiosks[0]?.last_sync ?? null, sent: sent.map((s) => s.key) };
  for (const e of dueEmails(data, new Date(), APP_URL)) {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      // The same key within a day is delivered once, even if the note below fails to save.
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": `lab:${e.key}` },
      body: JSON.stringify({ from: FROM, to: e.to, subject: e.subject, html: e.html }),
    });
    if (!r.ok) throw new Error(`Resend answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
    await rest("lab_emails", { method: "POST", body: JSON.stringify({ key: e.key, sent_to: e.to.join(", ") }) });
    n++;
  }
  return n;
}

Deno.serve(async (req) => {
  const secret = req.headers.get("x-lab-cron");
  if (!secret || !(await rpc<boolean>("lab_cron_secret_ok", { p_secret: secret }).catch(() => false))) return json({ error: "Not allowed" }, 403);
  // One failing must not stop the other.
  const [photos, emails] = await Promise.allSettled([copyPhotos(), sendEmails()]);
  const bad = [photos, emails].filter((r) => r.status === "rejected").map((r) => (r as PromiseRejectedResult).reason?.message);
  if (bad.length) console.error(bad.join("; "));
  return json({ photos, emails }, bad.length ? 500 : 200);
});
