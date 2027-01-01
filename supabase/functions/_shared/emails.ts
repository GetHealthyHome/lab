// The emails Lab Toolbox sends and when each is due. Plain functions (no Deno), so the app's tests cover them.

export interface ToolOut {
  asset_id: string;
  name: string;
  holder: string | null;
  holder_id: string | null;
  txn_id: string | null;
  out_since: string | null;
  due_at: string | null;
  overdue: boolean;
  state: string;
}
export interface Alert {
  alert_id: string;
  type: string;
  status: string;
  opened: string;
  asset_id: string | null;
  last_person_id: string | null;
  details: string | null;
}
export interface LabData {
  tools: ToolOut[];
  alerts: Alert[];
  people: { person_id: string; name: string }[];
  /** When anything was last checked out or in, and when a kiosk last reached us. */
  last_used: string | null;
  last_sync: string | null;
  settings: Record<string, string>;
  /** Keys of emails already sent. */
  sent: string[];
}
export interface Email {
  /** Marked as sent under this key, so it goes once. */
  key: string;
  to: string[];
  subject: string;
  html: string;
}

const TZ = "America/New_York";
const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "no due time";

/** "a@b.com, c@d.com" to a list; anything that isn't an address is dropped. */
export function addresses(v: string | undefined): string[] {
  return [...new Set((v ?? "").split(/[,;\s]+/).filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)))];
}

const page = (body: string, url: string) =>
  `<div style="font-family:Arial,Helvetica,sans-serif;color:#111827;max-width:640px;font-size:15px;line-height:1.5">${body}` +
  `<p style="margin-top:20px"><a href="${esc(url)}">Open Lab Toolbox</a></p></div>`;

const list = (title: string, rows: string[]) =>
  `<h3 style="margin:18px 0 4px">${esc(title)} (${rows.length})</h3>` +
  (rows.length ? `<ul style="margin:0;padding-left:20px">${rows.map((r) => `<li>${r}</li>`).join("")}</ul>` : `<p style="margin:0;color:#6b7280">None</p>`);

const outLine = (t: ToolOut) => `<b>${esc(t.name)}</b> (${esc(t.asset_id)}), ${esc(t.holder ?? t.holder_id)}, due ${esc(when(t.due_at))}`;

/** Every email due at this moment. Empty while emails are switched off. */
export function dueEmails(d: LabData, now: Date, url: string): Email[] {
  if (d.settings.emails_on !== "yes") return [];
  const sent = new Set(d.sent);
  const staff = addresses(d.settings.alert_email);
  const name = (id: string | null) => d.people.find((p) => p.person_id === id)?.name ?? id ?? "nobody on record";
  const tool = (id: string | null) => d.tools.find((t) => t.asset_id === id)?.name ?? id ?? "A tool";
  const overdue = d.tools.filter((t) => t.overdue && t.txn_id);
  const missing = d.alerts.filter((a) => a.type === "missing_tool" && (a.status === "open" || a.status === "acknowledged"));
  const out: Email[] = [];

  if (staff.length) {
    for (const t of overdue) {
      out.push({
        // A new due time is a new promise, so a tool that's late again is reported again.
        key: `overdue:${t.txn_id}:${t.due_at}`, to: staff,
        subject: `Not returned: ${t.name}, ${t.holder ?? t.holder_id}`,
        html: page(`<p>${outLine(t)}.</p><p>It went out ${esc(when(t.out_since))} and hasn't come back.</p>`, url),
      });
    }
    for (const a of missing) {
      out.push({
        key: `missing:${a.alert_id}`, to: staff,
        subject: `Missing tool: ${tool(a.asset_id)}`,
        html: page(`<p><b>${esc(tool(a.asset_id))}</b> isn't where the records say it should be.</p>` +
          `<p>Last checked out by <b>${esc(name(a.last_person_id))}</b>.${a.details ? ` ${esc(a.details)}` : ""}</p>`, url),
      });
    }
  }

  const local = (at: Date) => Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "numeric", hourCycle: "h23",
  }).formatToParts(at).map((p) => [p.type, p.value]));
  const dayOf = (at: Date) => { const p = local(at); return `${p.year}-${p.month}-${p.day}`; };
  const day = dayOf(now);
  const readers = addresses(d.settings.digest_email);
  const hour = /^\d{1,2}$/.test(d.settings.digest_hour ?? "") ? Number(d.settings.digest_hour) : 22;
  // Every night the lab was used, and every night after that until what's missing is back.
  const usedToday = !!d.last_used && dayOf(new Date(d.last_used)) === day;
  if (readers.length && Number(local(now).hour) === hour && (usedToday || overdue.length || missing.length)) {
    const later = d.tools.filter((t) => t.state === "out" && !t.overdue);
    const held = d.tools.filter((t) => t.state === "quarantined");
    const lost = missing.filter((a) => !overdue.some((t) => t.asset_id === a.asset_id));
    const gone = [...overdue.map((t) => t.name), ...lost.map((a) => tool(a.asset_id))];
    const subject = gone.length > 1 ? `${gone.length} tools missing`
      : gone.length ? `Tool missing: ${gone[0]}`
      : later.length ? `All tools returned, except ${later.length} not due yet` : "All tools returned";
    out.push({
      key: `digest:${day}`, to: readers, subject,
      html: page(
        `<h2 style="margin:0 0 4px">${esc(subject)}</h2>` +
        (gone.length ? list("Missing", [
          ...overdue.map((t) => `<b>${esc(t.name)}</b> (${esc(t.asset_id)})<br>Checked out by <b>${esc(t.holder ?? t.holder_id)}</b> ${esc(when(t.out_since))}, due back ${esc(when(t.due_at))}`),
          ...lost.map((a) => `<b>${esc(tool(a.asset_id))}</b> (${esc(a.asset_id)})<br>Not where the records say. Last checked out by <b>${esc(name(a.last_person_id))}</b>`),
        ]) : "") +
        (later.length ? list("Still out, not due yet", later.map(outLine)) : "") +
        (held.length ? list("Damaged and on hold", held.map((t) => `<b>${esc(t.name)}</b> (${esc(t.asset_id)})`)) : "") +
        `<p style="color:#6b7280">The kiosk last checked in ${d.last_sync ? esc(when(d.last_sync)) : "never"}.</p>`, url),
    });
  }
  return out.filter((e) => !sent.has(e.key));
}
