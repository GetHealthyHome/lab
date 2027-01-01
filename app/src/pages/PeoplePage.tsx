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
  const [pin, setPin] = useState<{ name: string; pin: string } | null>(null);
  const [choosing, setChoosing] = useState<Person | null>(null);
  const [pinError, setPinError] = useState<string | null>(null);
  async function givePin(p: Person) {
    if (p.has_pin && !window.confirm(`${p.name}'s old PIN stops working. Make a new one?`)) return;
    setPin(null);
    setPinError(null);
    try { setPin({ name: p.name, pin: await api.givePin(p.person_id) }); await reload(); } catch (e) { setPinError((e as Error).message); }
  }
  return (
    <div className="stack">
      <div className="pagehead">
        <div><h1>Students &amp; staff</h1><p className="muted">Who can check tools out at the kiosk. Each person needs a PIN. This doesn't let anyone into this app.</p></div>
        <button className="btn primary" onClick={() => setEditing(BLANK)}>Add a person</button>
      </div>
      <ErrorBanner error={error ?? pinError} />
      {pin && <section className="card stack tight" role="status" aria-label="New PIN">
        <h2>{pin.name}'s PIN</h2><div className="keybox code">{pin.pin}</div>
        <p className="muted">Write it down now, because it won't be shown again. It works at the kiosk in about 2 minutes.</p>
        <div><button className="btn small" onClick={() => setPin(null)}>I've written it down</button></div>
      </section>}
      {loading && data.length === 0 ? <p className="muted">Loading…</p> : data.length === 0 ? <div className="empty"><b>Nobody yet</b></div> : (
        <div className="tablewrap"><table className="table">
          <thead><tr><th>Name</th><th>At the kiosk</th><th className="hide-phone">Email</th><th /></tr></thead>
          <tbody>{data.map((p) => (
            <tr key={p.person_id} className={p.active ? "" : "inactive"}>
              <td><b>{p.name}</b><div className="subtle">{p.person_id}</div></td>
              <td>{ROLE[p.role]}{!p.active ? <span className="pill">Switched off</span> : !p.has_pin && <span className="pill warn">No PIN yet</span>}</td>
              <td className="hide-phone">{p.email}</td>
              <td className="actions">{p.active && (p.role === "student"
                ? <button className="btn link" aria-label={`${p.has_pin ? "New PIN" : "Give a PIN"} for ${p.name}`} onClick={() => givePin(p)}>{p.has_pin ? "New PIN" : "Give a PIN"}</button>
                : <button className="btn link" aria-label={`${p.has_pin ? "Change PIN" : "Choose a PIN"} for ${p.name}`} onClick={() => { setPin(null); setChoosing(p); }}>{p.has_pin ? "Change PIN" : "Choose a PIN"}</button>)}{" "}<button className="btn link" onClick={() => setEditing(p)}>Edit</button></td>
            </tr>))}</tbody>
        </table></div>)}
      {choosing && <ChoosePin person={choosing} onClose={() => setChoosing(null)} onSaved={async () => { setChoosing(null); await reload(); }} />}
      {editing && <Editor person={editing} ids={data.map((p) => p.person_id)} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await reload(); }} />}
    </div>
  );
}

function ChoosePin({ person, onClose, onSaved }: { person: Person; onClose: () => void; onSaved: () => Promise<void> }) {
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const box = { className: "input", type: "password", inputMode: "numeric", autoComplete: "off", maxLength: 6, required: true } as const;
  const digits = (v: string) => v.replace(/\D/g, "");
  return (
    <Dialog title={`${person.name}'s PIN`} save="Save PIN" onClose={onClose}
      onSave={async () => {
        if (pin.length !== 6) throw new Error("A PIN is 6 numbers.");
        if (pin !== again) throw new Error("Those two PINs don't match.");
        await api.choosePin(person.person_id, pin); await onSaved();
      }}>
      <p className="muted">{person.name} should type this themselves. It works at the kiosk in about 2 minutes{person.has_pin ? ", and the old PIN stops working" : ""}.</p>
      <label className="field"><span>6-digit PIN</span><input {...box} value={pin} onChange={(e) => setPin(digits(e.target.value))} /></label>
      <label className="field"><span>Same PIN again</span><input {...box} value={again} onChange={(e) => setAgain(digits(e.target.value))} /></label>
    </Dialog>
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
