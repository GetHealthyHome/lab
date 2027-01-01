import { useState, type FormEvent } from "react";
import { addresses } from "../../../supabase/functions/_shared/emails";
import { ErrorBanner } from "../components/Banner";
import * as api from "../lib/api";
import { useAuth } from "../lib/auth";
import { fmtDateTime } from "../lib/format";
import type { Kiosk, Member } from "../lib/types";
import { useLoad } from "../lib/useLoad";

interface Data { settings: Record<string, string> | null; members: Member[]; kiosks: Kiosk[] }

export default function SettingsPage() {
  const { role } = useAuth();
  const admin = role === "admin";
  const { data, error, reload } = useLoad<Data>(async () => {
    const [settings, members, kiosks] = await Promise.all([api.getSettings(), admin ? api.listMembers() : [], api.listKiosks()]);
    return { settings, members, kiosks };
  }, { settings: null, members: [], kiosks: [] });
  return (
    <div className="stack" style={{ maxWidth: 760 }}>
      <h1>Settings</h1>
      <ErrorBanner error={error} />
      {!admin && <div className="banner warn">Only an admin of this app can change these.</div>}
      {data.settings && <SettingsForm value={data.settings} admin={admin} onSaved={reload} />}
      {admin && <Access members={data.members} onChange={reload} />}
      {admin && <KioskKey kiosks={data.kiosks} onChange={reload} />}
    </div>
  );
}

/** What stops these settings being saved, or null. */
export function settingsProblem(s: Record<string, string>): string | null {
  for (const k of ["alert_email", "digest_email"]) {
    const typed = s[k].split(/[,;\s]+/).filter(Boolean);
    if (addresses(s[k]).length !== new Set(typed).size) return `Check the email addresses: ${typed.filter((e) => !addresses(e).length).join(", ")}`;
  }
  if (s.emails_on === "yes" && !s.alert_email.trim() && !s.digest_email.trim()) return "Add at least one email address before switching emails on.";
  return null;
}

function SettingsForm({ value, admin, onSaved }: { value: Record<string, string>; admin: boolean; onSaved: () => Promise<void> }) {
  const [s, setS] = useState(value);
  const [msg, setMsg] = useState<{ ok?: string; bad?: string }>({});
  const set = (k: string) => (e: { target: { value: string } }) => { setMsg({}); setS({ ...s, [k]: e.target.value }); };
  const input = (k: string, label: string, extra: object) => <label className="field"><span>{label}</span><input className="input" value={s[k]} onChange={set(k)} {...extra} /></label>;
  async function save(e: FormEvent) {
    e.preventDefault();
    const bad = settingsProblem(s);
    if (bad) return setMsg({ bad });
    try {
      await api.saveSettings(Object.fromEntries(Object.entries(s).filter(([k, v]) => v !== value[k])));
      setMsg({ ok: "Saved. The kiosk picks up changes within about 2 minutes." });
      await onSaved();
    } catch (err) { setMsg({ bad: (err as Error).message }); }
  }
  return (
    <form className="stack" onSubmit={save}>
      <fieldset className="card stack plain-card" disabled={!admin}>
        <h2>Borrowing</h2>
        <div className="grid2">
          {input("loan_hours", "Hours a tool can be out", { type: "number", min: 1, max: 720, step: "any", required: true })}
          {input("lab_close", "Lab closes at (tools are due by then)", { type: "time", required: true })}
          {input("grace_minutes", "Minutes late before it counts as overdue", { type: "number", min: 0, max: 1440, required: true })}
          <label className="field"><span>Someone with an overdue tool</span><select className="select" value={s.hold_overdue} onChange={set("hold_overdue")}>
            <option value="yes">can't take another</option><option value="no">can still borrow</option></select></label>
        </div>
      </fieldset>
      <fieldset className="card stack plain-card" disabled={!admin}>
        <h2>Emails <span className={`pill ${value.emails_on === "yes" ? "ok" : "warn"}`}>{value.emails_on === "yes" ? "On" : "Off"}</span></h2>
        <label className="field"><span>Send emails</span><select className="select" value={s.emails_on} onChange={set("emails_on")}>
          <option value="no">Off: nobody gets anything</option><option value="yes">On</option></select></label>
        {input("alert_email", "Tell right away when a tool is overdue or missing", { placeholder: "name@example.com, another@example.com" })}
        <div className="grid2">
          {input("digest_email", "Nightly 'All tools returned' or 'Tool missing' email goes to", { placeholder: "name@example.com" })}
          <label className="field"><span>At</span><select className="select" value={s.digest_hour} onChange={set("digest_hour")}>
            {Array.from({ length: 24 }, (_, h) => <option key={h} value={String(h)}>{h % 12 || 12}:00 {h < 12 ? "AM" : "PM"}</option>)}</select></label>
        </div>
      </fieldset>
      {msg.bad && <div className="banner bad" role="alert">{msg.bad}</div>}
      {msg.ok && <div className="banner ok" role="status">{msg.ok}</div>}
      {admin && <div className="row end"><button className="btn primary">Save settings</button></div>}
    </form>
  );
}

function Access({ members, onChange }: { members: Member[]; onChange: () => Promise<void> }) {
  const { session } = useAuth();
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const act = async (p: Promise<void>) => { setError(null); try { await p; setEmail(""); await onChange(); } catch (e) { setError((e as Error).message); } };
  return (
    <section className="card stack" aria-label="Who can open this app">
      <div><h2>Who can open this app</h2><p className="muted">Only these people, whatever access they have elsewhere. Admins can also change settings and this list.</p></div>
      <div className="tablewrap"><table className="table"><tbody>{members.map((m) => (
        <tr key={m.profile_id}><td><b>{m.name || m.email}</b><div className="subtle">{m.email}{!m.active && " · login switched off"}</div></td>
          <td className="actions">{m.profile_id === session?.user.id ? <span className="subtle">You ({m.role})</span> : <>
            <select className="select" style={{ width: "auto" }} aria-label={`Level for ${m.name || m.email}`} value={m.role} onChange={(e) => act(api.setMember(m.email, e.target.value as Member["role"]))}>
              <option value="staff">Staff</option><option value="admin">Admin</option></select>{" "}
            <button className="btn link" onClick={() => window.confirm(`Take ${m.name || m.email} off the list?`) && act(api.setMember(m.email, null))}>Remove</button></>}</td></tr>))}</tbody></table></div>
      <form className="row wrap" onSubmit={(e) => { e.preventDefault(); act(api.setMember(email, "staff")); }}>
        <input className="input grow" type="email" aria-label="Email of the person to add" placeholder="Their Healthy Home login email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <button className="btn">Add</button>
      </form>
      <ErrorBanner error={error} />
    </section>
  );
}

function KioskKey({ kiosks, onChange }: { kiosks: Kiosk[]; onChange: () => Promise<void> }) {
  const [key, setKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const id = kiosks[0]?.kiosk_id ?? "gate-1"; // shortcut: one kiosk, add a picker when the lab gets a second
  async function make() {
    if (kiosks.length && !window.confirm("The kiosk stops syncing until the new key is typed in. Make a new key?")) return;
    setError(null);
    try { setKey(await api.newKioskKey(id)); await onChange(); } catch (e) { setError((e as Error).message); }
  }
  return (
    <section className="card stack" aria-label="Kiosk">
      <div><h2>Kiosk</h2><p className="muted">{kiosks[0]?.last_sync ? `${id} last checked in ${fmtDateTime(kiosks[0].last_sync)}.` : "The kiosk isn't connected yet."}</p></div>
      {key ? <><div className="keybox code">{key}</div><p className="subtle">Type this into the kiosk's settings file now. It won't be shown again.</p></> : <button className="btn small" onClick={make}>Make a key for the kiosk</button>}
      <ErrorBanner error={error} />
    </section>
  );
}
