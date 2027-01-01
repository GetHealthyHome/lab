// Every read and write the app makes, in one place.
import { supabase } from "./supabase";
import type { Alert, Check, Damage, Kiosk, Member, Person, Tool, Txn } from "./types";

function check<T>(r: { data: T | null; error: { message: string; code?: string } | null }): T {
  if (r.error) {
    if (r.error.code === "23505") throw new Error(/serial/.test(r.error.message) ? "A tool of that brand already has this serial number." : "That number is already used by another one.");
    throw new Error(r.error.message);
  }
  return r.data as T;
}

export const listTools = async (): Promise<Tool[]> => check(await supabase.from("lab_v_tools").select("*").order("name").order("asset_id"));

export type ToolFields = Pick<Tool, "name" | "category" | "brand" | "model" | "serial" | "spot_id" | "notes" | "photo_source_url">;
export async function saveTool(assetId: string, t: ToolFields & { status?: Tool["status"]; nfc_uid?: null }, isNew: boolean): Promise<void> {
  if (isNew) check(await supabase.from("lab_tools").insert({ asset_id: assetId, ...t }));
  // a changed picture address deserves a fresh try
  else check(await supabase.from("lab_tools").update({ ...t, photo_error: null }).eq("asset_id", assetId));
}

/** Short-lived links to photos (the bucket is private), keyed by path. */
export async function signPhotoUrls(paths: string[], seconds = 3600): Promise<Record<string, string>> {
  const rows = check(await supabase.storage.from("lab-photos").createSignedUrls(paths, seconds));
  return Object.fromEntries(rows.flatMap((r) => (r.path && r.signedUrl && !r.error ? [[r.path, r.signedUrl]] : [])));
}
/** Stores a new photo and points the tool at it. The old file stays: an offline kiosk may still need it. */
export async function uploadToolPhoto(assetId: string, photo: Blob): Promise<string> {
  const path = `tools/${crypto.randomUUID()}.jpg`;
  const up = await supabase.storage.from("lab-photos").upload(path, photo, { contentType: "image/jpeg" });
  if (up.error) throw new Error(up.error.message);
  check(await supabase.from("lab_tools").update({ photo_path: path, photo_source_url: null, photo_error: null }).eq("asset_id", assetId));
  return path;
}

const PERSON = "person_id, id_code, name, email, role, active, has_pin";
export const listPeople = async (): Promise<Person[]> => check(await supabase.from("lab_people").select(PERSON).order("name"));
export async function savePerson(p: Person, isNew: boolean): Promise<void> {
  const { person_id, has_pin: _, ...rest } = p; // the database works has_pin out
  if (isNew) check(await supabase.from("lab_people").insert({ person_id, ...rest }));
  else check(await supabase.from("lab_people").update(rest).eq("person_id", person_id));
}

/** Makes a new PIN and returns it, the only time it can be seen. */
export const givePin = async (personId: string): Promise<string> => check(await supabase.rpc("lab_give_pin", { p_person_id: personId }));
/** Staff pick their own 6 digits. */
export const choosePin = async (personId: string, pin: string): Promise<void> => { check(await supabase.rpc("lab_choose_pin", { p_person_id: personId, p_pin: pin })); };

export const listOpenAlerts = async (): Promise<Alert[]> =>
  check(await supabase.from("lab_alerts").select("*").in("status", ["open", "acknowledged"]).order("opened", { ascending: false }));
export const listOpenDamage = async (): Promise<Damage[]> =>
  check(await supabase.from("lab_damage").select("*").is("resolved_at", null).order("opened", { ascending: false }));
export const listKiosks = async (): Promise<Kiosk[]> => check(await supabase.from("lab_kiosks").select("*").order("kiosk_id"));
export const lastCheck = async (): Promise<Check | null> =>
  check(await supabase.from("lab_checks").select("*").order("day", { ascending: false }).limit(1).maybeSingle());

/** The newest 200 checkouts and returns, for one tool or person, or everyone. */
export async function listHistory(filter: { asset_id?: string; person_id?: string } = {}): Promise<Txn[]> {
  let q = supabase.from("lab_transactions").select("txn_id, ts, asset_id, person_id, action, override_by, kiosk_id, gate_photo");
  if (filter.asset_id) q = q.eq("asset_id", filter.asset_id);
  if (filter.person_id) q = q.eq("person_id", filter.person_id);
  return check(await q.order("ts", { ascending: false }).order("seq", { ascending: false }).limit(200));
}

const run = async (fn: string, args: Record<string, unknown>) => { check(await supabase.rpc(fn, args)); };
export const recordReturn = (assetId: string) => run("lab_record_return", { p_asset_id: assetId });
export const extendLoan = (txnId: string, due: string, reason: string) => run("lab_extend", { p_txn_id: txnId, p_due_at: due, p_reason: reason });
export const answerAlert = (id: string, status: Alert["status"], note: string) => run("lab_answer_alert", { p_alert_id: id, p_status: status, p_note: note });
export const endHold = (assetId: string, status: "available" | "retired", note: string) => run("lab_end_hold", { p_asset_id: assetId, p_status: status, p_note: note });
export const signCheck = (confirmed: number, exceptions: Check["exceptions"]) => run("lab_sign_check", { p_confirmed: confirmed, p_exceptions: exceptions });

export async function getSettings(): Promise<Record<string, string>> {
  const rows = check(await supabase.from("lab_settings").select("key, value")) as { key: string; value: string }[];
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}
export async function saveSettings(changed: Record<string, string>): Promise<void> {
  for (const [key, value] of Object.entries(changed)) {
    const rows = check(await supabase.from("lab_settings").update({ value }).eq("key", key).select("key"));
    if (!rows.length) throw new Error("Only an admin of this app can change settings.");
  }
}
export const listMembers = async (): Promise<Member[]> => check(await supabase.rpc("lab_members_list"));
/** A null role takes the person off the list. */
export const setMember = (email: string, role: Member["role"] | null) => run("lab_set_member", { p_email: email, p_role: role });
export const newKioskKey = async (kioskId: string): Promise<string> => check(await supabase.rpc("lab_new_kiosk_key", { p_kiosk_id: kioskId }));
