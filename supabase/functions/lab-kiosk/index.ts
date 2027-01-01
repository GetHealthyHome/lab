// The gate kiosk's only door: it sends its own key (Settings > Kiosk) as x-lab-key, never a person's login.
//   POST {op: "push", kind, payload}  one queued record; safe to repeat
//   POST {op: "pin_key", key}         what it makes PIN marks with, so the website can give PINs too
//   POST {op: "pull"}                 tools, people, settings and staff answers
//   PUT  ?photo=<file name>           a gate, damage or tool photo; answers {path}
//   GET  ?photo=<path>                a tool photo, so the kiosk can show it offline
import { imageType, json, MAX_PHOTO, readPhoto, rpc, savePhoto } from "../_shared/lab.ts";

Deno.serve(async (req) => {
  try {
    const key = req.headers.get("x-lab-key");
    const kiosk = key ? await rpc<string | null>("lab_kiosk_for_key", { p_key: key }) : null;
    if (!kiosk) return json({ error: "This kiosk's key isn't recognized" }, 403);
    const photo = new URL(req.url).searchParams.get("photo");

    if (req.method === "PUT") {
      if (!photo || !/^[\w-]{1,100}\.(jpg|jpeg|png)$/.test(photo)) return json({ error: "Bad photo name" }, 400);
      if (Number(req.headers.get("content-length")) > MAX_PHOTO) return json({ error: "Photo over 5 MB" }, 413);
      const bytes = new Uint8Array(await req.arrayBuffer());
      const type = imageType(bytes);
      if (!type || bytes.length > MAX_PHOTO) return json({ error: "Not a photo, or over 5 MB" }, 400);
      const path = `kiosk/${kiosk.replace(/[^\w-]/g, "_")}/${photo}`; // the same file sent again lands in the same place
      await savePhoto(path, bytes, type);
      return json({ path });
    }
    if (req.method === "GET") {
      if (!photo || !/^(tools|kiosk)\/[\w./-]+$/.test(photo) || photo.includes("..")) return json({ error: "Bad photo path" }, 400);
      const r = await readPhoto(photo);
      return new Response(r.body, { headers: { "Content-Type": r.headers.get("content-type") ?? "image/jpeg" } });
    }
    const body = await req.json();
    if (body.op === "pull") return json(await rpc("lab_kiosk_pull"));
    if (body.op === "pin_key") {
      await rpc("lab_kiosk_pin_key", { p_key: body.key });
      return json({ ok: true });
    }
    if (body.op === "push" && typeof body.kind === "string" && body.payload && typeof body.payload === "object") {
      await rpc("lab_kiosk_push", { p_kiosk: kiosk, p_kind: body.kind, p: body.payload });
      return json({ ok: true });
    }
    return json({ error: "Unknown request" }, 400);
  } catch (e) {
    console.error((e as Error).message);
    return json({ error: (e as Error).message }, 500);
  }
});
