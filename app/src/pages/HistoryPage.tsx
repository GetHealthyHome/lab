import { useEffect, useState } from "react";
import { ErrorBanner } from "../components/Banner";
import ToolPhoto from "../components/ToolPhoto";
import * as api from "../lib/api";
import { fmtDateTime } from "../lib/format";
import { usePhotoUrls } from "../lib/photos";
import type { Person, Tool, Txn } from "../lib/types";
import { useLoad } from "../lib/useLoad";

export default function HistoryPage() {
  const { data: lists, error: listError } = useLoad<{ tools: Tool[]; people: Person[] }>(
    async () => { const [tools, people] = await Promise.all([api.listTools(), api.listPeople()]); return { tools, people }; }, { tools: [], people: [] });
  const [pick, setPick] = useState(""); // "t:HHA-001", "p:S-1" or everyone
  const [rows, setRows] = useState<Txn[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setRows(null);
    setError(null);
    const id = pick.slice(2);
    api.listHistory(pick.startsWith("t:") ? { asset_id: id } : pick.startsWith("p:") ? { person_id: id } : {})
      .then((r) => live && setRows(r), (e) => live && setError(e.message));
    return () => { live = false; };
  }, [pick]);
  const photos = usePhotoUrls((rows ?? []).map((r) => r.gate_photo));
  const tool = (id: string) => lists.tools.find((t) => t.asset_id === id)?.name ?? id;
  const person = (id: string) => lists.people.find((p) => p.person_id === id)?.name ?? id;
  return (
    <div className="stack">
      <h1>History</h1>
      <label className="field" style={{ maxWidth: 420 }}><span>Show a tool or a person</span>
        <select className="select" value={pick} onChange={(e) => setPick(e.target.value)}>
          <option value="">Everything, newest first</option>
          <optgroup label="People">{lists.people.map((p) => <option key={p.person_id} value={`p:${p.person_id}`}>{p.name}</option>)}</optgroup>
          <optgroup label="Tools">{lists.tools.map((t) => <option key={t.asset_id} value={`t:${t.asset_id}`}>{t.name} ({t.asset_id})</option>)}</optgroup>
        </select></label>
      <ErrorBanner error={listError ?? error} />
      {!rows ? !error && <p className="muted">Loading…</p> : rows.length === 0 ? <div className="empty"><b>No checkouts yet</b></div> : (
        <div className="tablewrap"><table className="table">
          <thead><tr><th>When</th><th>What</th><th>Tool</th><th>Who</th><th>Photo</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.txn_id}><td>{fmtDateTime(r.ts)}</td>
              <td><span className={`pill ${r.action === "out" ? "warn" : "ok"}`}>{r.action === "out" ? "Took" : "Returned"}</span></td>
              <td>{tool(r.asset_id)} <span className="subtle">{r.asset_id}</span></td>
              <td>{person(r.person_id)}{r.kiosk_id === "dashboard" && <div className="subtle">recorded by {r.override_by}</div>}</td>
              <td>{r.gate_photo && photos.has(r.gate_photo) && <a href={photos.get(r.gate_photo)} target="_blank" rel="noreferrer" title="Open full size">
                <ToolPhoto url={photos.get(r.gate_photo)} name={`${person(r.person_id)} at the kiosk`} /></a>}</td></tr>))}</tbody>
        </table></div>)}
      {rows?.length === 200 && <p className="subtle">Showing the newest 200.</p>}
    </div>
  );
}
