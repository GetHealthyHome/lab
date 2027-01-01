export const TZ = "America/New_York";

export const fmtDateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("en-US", { timeZone: TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";

/** "25 min", "3 hours", "2 days": how long ago something was. */
export function ago(iso: string, now = Date.now()): string {
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} hour${h === 1 ? "" : "s"}`;
  return `${Math.round(h / 24)} days`;
}

/** The next asset number in the run already used: HHA-041 after HHA-040. */
export function nextAssetId(ids: string[]): string {
  let best = { prefix: "HHA-", n: 0, width: 3 };
  for (const id of ids) {
    const m = /^(.*?)(\d+)$/.exec(id);
    if (m && Number(m[2]) > best.n) best = { prefix: m[1], n: Number(m[2]), width: m[2].length };
  }
  return best.prefix + String(best.n + 1).padStart(best.width, "0");
}
