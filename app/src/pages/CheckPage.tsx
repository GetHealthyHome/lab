import { useState } from "react";
import { ErrorBanner } from "../components/Banner";
import * as api from "../lib/api";
import type { Tool } from "../lib/types";
import { useLoad } from "../lib/useLoad";

const EXPECT: Record<Tool["state"], string> = { available: "Should be here", out: "Out with", missing: "Reported missing", quarantined: "On hold, kept aside", retired: "" };

/** Walk the cage once a night: every tool starts as "as expected", and only surprises are ticked. */
export default function CheckPage() {
  const { data, loading, error } = useLoad<Tool[]>(async () => (await api.listTools()).filter((t) => t.status !== "retired"), []);
  const [wrong, setWrong] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const count = Object.keys(wrong).length;
  async function sign() {
    setBusy(true);
    setFailed(null);
    try {
      await api.signCheck(data.length - count, data.filter((t) => t.asset_id in wrong).map((t) => ({ asset_id: t.asset_id, name: t.name, note: wrong[t.asset_id].trim() })));
      setSaved(true);
    } catch (e) { setFailed((e as Error).message); }
    setBusy(false);
  }
  if (saved) return <div className="stack"><h1>Nightly check</h1><div className="banner ok">Signed off. {data.length - count} of {data.length} tools were as expected.</div></div>;
  return (
    <div className="stack">
      <div><h1>Nightly check</h1><p className="muted">Walk the cage and tick only the tools that aren't the way this list says. Then sign off.</p></div>
      <ErrorBanner error={error ?? failed} />
      {loading ? <p className="muted">Loading…</p> : data.length === 0 ? <div className="empty"><b>No tools yet</b></div> : (
        <>
          <div className="tablewrap"><table className="table">
            <thead><tr><th>Tool</th><th>The records say</th><th>Not right</th></tr></thead>
            <tbody>{data.map((t) => (
              <tr key={t.asset_id}>
                <td><b>{t.name}</b><div className="subtle">{[t.asset_id, t.spot_id].filter(Boolean).join(" · ")}</div></td>
                <td>{EXPECT[t.state]}{t.state === "out" && ` ${t.holder ?? t.holder_id}`}</td>
                <td><label className="check"><input type="checkbox" aria-label={`${t.name} is not right`} checked={t.asset_id in wrong}
                  onChange={(e) => setWrong((w) => { const { [t.asset_id]: _, ...rest } = w; return e.target.checked ? { ...rest, [t.asset_id]: "" } : rest; })} /></label>
                  {t.asset_id in wrong && <input className="input" aria-label={`What's wrong with ${t.name}`} placeholder="What did you find?" value={wrong[t.asset_id]} onChange={(e) => setWrong({ ...wrong, [t.asset_id]: e.target.value })} />}</td>
              </tr>))}</tbody>
          </table></div>
          <button className="btn primary big" disabled={busy} onClick={sign}>{busy ? "Saving…" : `Sign off: ${data.length - count} right, ${count} not`}</button>
        </>)}
    </div>
  );
}
