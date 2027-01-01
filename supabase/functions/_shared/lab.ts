// Server-side calls shared by Lab Toolbox's edge functions. Service role: never import from the app.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const URL_BASE = Deno.env.get("SUPABASE_URL")!;
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const BUCKET = "lab-photos";

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const r = await fetch(URL_BASE + path, {
    ...init,
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json", ...(init.headers as Record<string, string> ?? {}) },
  });
  if (!r.ok) throw new Error(`${init.method ?? "GET"} ${path.split("?")[0]} failed (${r.status}): ${(await r.text()).slice(0, 300)}`);
  return r;
}

export async function rest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const text = await (await call(`/rest/v1/${path}`, init)).text();
  return (text ? JSON.parse(text) : null) as T;
}

export const rpc = <T>(fn: string, args: Record<string, unknown> = {}) =>
  rest<T>(`rpc/${fn}`, { method: "POST", body: JSON.stringify(args) });

export const savePhoto = (path: string, bytes: Uint8Array, type: string) =>
  call(`/storage/v1/object/${BUCKET}/${path}`, { method: "POST", body: bytes as BodyInit, headers: { "Content-Type": type, "x-upsert": "true" } });

export const readPhoto = (path: string) => call(`/storage/v1/object/${BUCKET}/${path}`);

/** What kind of picture these bytes really are, whatever the sender called them. Null when they aren't one. */
export function imageType(b: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  const word = (i: number) => String.fromCharCode(...b.slice(i, i + 4));
  return word(0) === "RIFF" && word(8) === "WEBP" ? "image/webp" : null;
}

export const MAX_PHOTO = 5 * 1024 * 1024;
