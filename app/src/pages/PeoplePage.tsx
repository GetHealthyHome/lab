import { useState } from "react";
import { ErrorBanner } from "../components/Banner";
import Dialog from "../components/Dialog";
import * as api from "../lib/api";
import { nextPersonId } from "../lib/format";
import type { Person } from "../lib/types";
import { useLoad } from "../lib/useLoad";

const ROLE = { student: "Student", instructor: "Instructor", supervisor: "Supervisor" } as const;
const BLANK: Person = { person_id: "", id_code: null, name: "", email: null, role: "student", active: true };

export default function PeoplePage() {
  const { data, loading, error, reload } = useLoad<Person[]>(api.listPeople, []);
  const [editing, setEditing] = useState<Person | null>(null);
  return (
    <div className="stack">
      <div className="pagehead">
        <div><h1>Students &amp; staff</h1><p className="muted">Who can check tools out at the kiosk. An instructor gives each person their PIN there. This doesn't let anyone into this app.</p></div>
        <button className="btn primary" onClick={() => setEditing(BLANK)}>Add a person</button>
      </div>
      <ErrorBanner error={error} />
      {loading && data.length === 0 ? <p className="muted">Loading…</p> : data.length === 0 ? <div className="empty"><b>Nobody yet</b></div> : (
        <div className="tablewrap"><table className="table">
          <thead><tr><th>Name</th><th>At the kiosk</th><th className="hide-phone">Email</th><th /></tr></thead>
          <tbody>{data.map((p) => (
            <tr key={p.person_id} className={p.active ? "" : "inactive"}>
              <td><b>{p.name}</b><div className="subtle">{p.person_id}</div></td>
              <td>{ROLE[p.role]}{!p.active && <span className="pill">Switched off</span>}</td>
              <td className="hide-phone">{p.email}</td>
              <td className="actions"><button className="btn link" onClick={() => setEditing(p)}>Edit</button></td>
            </tr>))}</tbody>
        </table></div>)}
      {editing && <Editor person={editing} ids={data.map((p) => p.person_id)} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await reload(); }} />}
    </div>
  );
}

function Editor({ person, ids, onClose, onSaved }: { person: Person; ids: string[]; onClose: () => void; onSaved: () => Promise<void> }) {
  const isNew = person === BLANK;
  const [p, setP] = useState(isNew ? { ...person, person_id: nextPersonId(person.role, ids) } : person);
  return (
    <Dialog title={isNew ? "Add a person" : person.name} onClose={onClose}
      onSave={async () => { await api.savePerson({ ...p, person_id: p.person_id.trim(), name: p.name.trim(), email: p.email?.trim() || null }, isNew); await onSaved(); }}>
      <label className="field"><span>Name</span><input className="input" value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} required /></label>
      <label className="field"><span>At the kiosk they are</span>
        <select className="select" value={p.role} onChange={(e) => { const role = e.target.value as Person["role"]; setP({ ...p, role, person_id: isNew ? nextPersonId(role, ids) : p.person_id }); }}>
          {Object.entries(ROLE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select></label>
      <label className="field"><span>ID</span><input className="input" value={p.person_id} onChange={(e) => setP({ ...p, person_id: e.target.value })} disabled={!isNew} required /></label>
      <label className="field"><span>Email (optional)</span><input className="input" type="email" value={p.email ?? ""} onChange={(e) => setP({ ...p, email: e.target.value })} /></label>
      {!isNew && <label className="check"><input type="checkbox" checked={p.active} onChange={(e) => setP({ ...p, active: e.target.checked })} /> Can use the kiosk</label>}
    </Dialog>
  );
}
