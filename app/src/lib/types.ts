export type ToolState = "available" | "out" | "missing" | "quarantined" | "retired";

/** One tool, from lab_v_tools. */
export interface Tool {
  asset_id: string;
  /** Three characters for labels and notes, such as K7M. */
  code: string;
  qr_code: string | null;
  name: string;
  category: string | null;
  brand: string | null;
  model: string | null;
  serial: string | null;
  spot_id: string | null;
  status: "available" | "quarantined" | "retired";
  notes: string | null;
  nfc_uid: string | null;
  photo_path: string | null;
  photo_source_url: string | null;
  photo_error: string | null;
  state: ToolState;
  txn_id: string | null;
  holder_id: string | null;
  holder: string | null;
  out_since: string | null;
  due_at: string | null;
  overdue: boolean;
}
export interface Person {
  person_id: string;
  id_code: string | null;
  name: string;
  email: string | null;
  role: "student" | "instructor" | "supervisor";
  active: boolean;
  has_pin?: boolean;
}
export interface Alert {
  alert_id: string;
  opened: string;
  type: string;
  asset_id: string | null;
  spot_id: string | null;
  last_person_id: string | null;
  details: string | null;
  snapshot_photo: string | null;
  gate_photo: string | null;
  status: "open" | "acknowledged" | "resolved" | "false_alarm";
  resolved_by: string | null;
  resolution_note: string | null;
}
export interface Damage {
  report_id: string;
  asset_id: string;
  reported_by: string | null;
  severity: string;
  tags: string | null;
  notes: string | null;
  photo: string | null;
  opened: string;
  resolved_at: string | null;
}
export interface Txn {
  txn_id: string;
  ts: string;
  asset_id: string;
  person_id: string;
  action: "out" | "in";
  override_by: string | null;
  kiosk_id: string;
  gate_photo: string | null;
}
export interface Check { day: string; signed_by: string; signed_at: string; confirmed: number; exceptions: { asset_id: string; name: string; note: string }[] }
export interface Kiosk { kiosk_id: string; last_sync: string | null; queue_size: number | null }
export interface Member { profile_id: string; name: string; email: string; role: "admin" | "staff"; active: boolean }
