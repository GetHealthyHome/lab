import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ErrorBanner } from "../components/Banner";
import Dialog from "../components/Dialog";
import ToolPhoto from "../components/ToolPhoto";
import * as api from "../lib/api";
import { ago, fmtDateTime } from "../lib/format";
import { usePhotoUrls } from "../lib/photos";
import type { Alert, Check, Damage, Kiosk, Person, Tool } from "../lib/types";
import { useLoad } from "../lib/useLoad";

interface Data { tools: Tool[]; alerts: Alert[]; damage: Damage[]; people: Person[]; kiosks: Kiosk[]; check: Check | null }
async function load(): Promise<Data> {
  const [tools, alerts, damage, people, kiosks, check] = await Promise.all([
    api.listTools(), api.listOpenAlerts(), api.listOpenDamage(), api.listPeople(), api.listKiosks(), api.lastCheck()]);
  return { tools, alerts, damage, people, kiosks, check };
}

const ALERT_LABEL: Record<string, string> = {
  missing_tool: "Missing tool", damage: "Damage reported", kit_incomplete: "Kit came back short", pin_lockout: "Too many wrong PINs",
};
const words = (s: string) => s.replace(/_/g, " ");
/** A kiosk that hasn't reported for this long is called out: it normally reports every 30 seconds. */
const QUIET_MS = 15 * 60 * 1000;

/** Overdue first, then whatever is due soonest. */
export const outFirst = (tools: Tool[]) =>
  tools.filter((t) => t.state !== "available" && t.txn_id)
    .sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.due_at ?? "9").localeCompare(b.due_at ?? "9"));

type Doing = { kind: "return" | "extend" | "release" | "retire"; tool: Tool } | { kind: "alert"; alert: Alert } | null;

export default function DashboardPage() {
  const { data, loading, error, reload } = useLoad<Data>(load, { tools: [], alerts: [], damage: [], people: [], kiosks: [], check: null });
  const [doing, setDoing] = useState<Doing>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => { // left open on a desk, it keeps itself current
    const t = setInterval(reload, 60_000);
    return () => clearInterval(t);
  }, [reload]);

  const out = outFirst(data.tools);
  const overdue = out.filter((t) => t.overdue);
  const held = data.tools.filter((t) => t.status === "quarantined");
  const untagged = data.tools.filter((t) => t.status !== "retired" && !t.nfc_uid).length;
  const photos = usePhotoUrls([...out, ...held].map((t) => t.photo_path));
  const pic = (t: Tool) => (t.photo_path ? photos.get(t.photo_path) : undefined);
  const person = (id: string | null) => data.people.find((p) => p.person_id === id)?.name ?? id ?? "nobody on record";
  const toolName = (id: string | null) => data.tools.find((t) => t.asset_id === id)?.name ?? id;
  const done = async () => { setDoing(null); await reload(); };

  if (loading && data.tools.length === 0) return <p className="muted">Loading…</p>;
  return (
    <div className="stack">
      <h1>Dashboard</h1>
      <ErrorBanner error={error ?? failed} />
      {data.kiosks.filter((k) => k.last_sync && Date.now() - Date.parse(k.last_sync) > QUIET_MS).map((k) => (
        <div key={k.kiosk_id} className="banner warn">The kiosk ({k.kiosk_id}) last checked in {ago(k.last_sync!)} ago. Checkouts since then aren't shown here yet.</div>
      ))}
      <div className="tiles">
        <div className="tile"><span>Tools out</span><b>{out.length}</b></div>
        <div className={`tile${overdue.length ? " bad" : ""}`}><span>Overdue</span><b>{overdue.length}</b></div>
        <div className={`tile${data.alerts.length ? " warn" : ""}`}><span>Open alerts</span><b>{data.alerts.length}</b></div>
        <div className={`tile${held.length ? " warn" : ""}`}><span>Damaged, on hold</span><b>{held.length}</b></div>
        <Link className="tile" to="/tools?show=untagged"><span>Still need a tag</span><b>{untagged}</b></Link>
      </div>

      <section className="stack tight" aria-label="Out now">
        <h2>Out now</h2>
        {out.length === 0 ? <div className="empty"><b>Every tool is in</b></div> : (
          <div className="tablewrap"><table className="table">
            <thead><tr><th className="photocell" aria-label="Photo" /><th>Tool</th><th>Who has it</th><th className="hide-phone">Out for</th><th>Due</th><th /></tr></thead>
            <tbody>{out.map((t) => (
              <tr key={t.asset_id} className={t.overdue ? "late" : ""}>
                <td className="photocell"><ToolPhoto url={pic(t)} name={t.name} /></td>
                <td><b>{t.name}</b><div className="subtle">{t.asset_id}</div></td>
                <td>{t.holder ?? t.holder_id}</td>
                <td className="hide-phone">{t.out_since && ago(t.out_since)}</td>
                <td>{t.overdue && <span className="pill bad">Overdue</span>} {fmtDateTime(t.due_at) || "No due time"}</td>
                <td className="actions">
                  <button className="btn link" onClick={() => setDoing({ kind: "extend", tool: t })}>Extend</button>
                  <button className="btn link" onClick={() => setDoing({ kind: "return", tool: t })}>It's back</button>
                </td>
              </tr>))}</tbody>
          </table></div>)}
      </section>

      <section className="stack tight" aria-label="Alerts">
        <h2>Alerts</h2>
        {data.alerts.length === 0 ? <p className="muted">Nothing needs a look.</p> : data.alerts.map((a) => (
          <div key={a.alert_id} className="card row wrap">
            <div className="grow">
              <b>{ALERT_LABEL[a.type] ?? words(a.type)}{a.asset_id ? `: ${toolName(a.asset_id)}` : ""}</b>
              {a.status === "acknowledged" && <span className="pill">Being looked into</span>}
              <div className="subtle">{fmtDateTime(a.opened)}{a.last_person_id ? ` · last with ${person(a.last_person_id)}` : ""}{a.details ? ` · ${a.details}` : ""}</div>
            </div>
            {a.status === "open" && <button className="btn" onClick={() => { setFailed(null); api.answerAlert(a.alert_id, "acknowledged", "").then(reload, (e) => setFailed(e.message)); }}>I'm on it</button>}
            <button className="btn primary" onClick={() => setDoing({ kind: "alert", alert: a })}>Close it</button>
          </div>))}
      </section>

      {held.length > 0 && (
        <section className="stack tight" aria-label="Damaged, on hold">
          <h2>Damaged, on hold</h2>
          {held.map((t) => (
            <div key={t.asset_id} className="card row wrap">
              <ToolPhoto url={pic(t)} name={t.name} />
              <div className="grow"><b>{t.name}</b> <span className="subtle">{t.asset_id}</span>
                {data.damage.filter((d) => d.asset_id === t.asset_id).map((d) => (
                  <div key={d.report_id} className="subtle">{words(d.severity)}: {[d.tags, d.notes].filter(Boolean).join(", ")} · {person(d.reported_by)}, {fmtDateTime(d.opened)}</div>))}
              </div>
              <button className="btn" onClick={() => setDoing({ kind: "retire", tool: t })}>Retire it</button>
              <button className="btn primary" onClick={() => setDoing({ kind: "release", tool: t })}>Safe to use again</button>
            </div>))}
        </section>)}

      <p className="subtle">Last nightly check: {data.check ? `${data.check.day}, signed by ${data.check.signed_by}${data.check.exceptions.length ? `, ${data.check.exceptions.length} not where expected` : ", all in place"}` : "none yet"}. <Link to="/check">Do tonight's check</Link></p>

      {doing && <Action doing={doing} onClose={() => setDoing(null)} onDone={done} />}
    </div>
  );
}

function Action({ doing, onClose, onDone }: { doing: NonNullable<Doing>; onClose: () => void; onDone: () => Promise<void> }) {
  const [note, setNote] = useState("");
  const [status, setStatus] = useState<"resolved" | "false_alarm">("resolved");
  const [due, setDue] = useState("");
  const then = (p: Promise<void>) => p.then(onDone);
  const noteField = (label: string, required = true) => (
    <label className="field"><span>{label}</span><textarea className="input" rows={3} value={note} onChange={(e) => setNote(e.target.value)} required={required} /></label>);

  if (doing.kind === "alert") {
    return (
      <Dialog title="Close this alert" save="Close it" onClose={onClose} onSave={() => then(api.answerAlert(doing.alert.alert_id, status, note))}>
        <label className="field"><span>What was it?</span>
          <select className="select" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="resolved">Sorted out</option><option value="false_alarm">False alarm</option>
          </select></label>
        {noteField("What happened")}
      </Dialog>);
  }
  const { tool } = doing;
  if (doing.kind === "return") {
    return <Dialog title={`${tool.name} is back`} save="Record the return" onClose={onClose} onSave={() => then(api.recordReturn(tool.asset_id))}>
      <p>Use this when {tool.holder ?? "the student"} brought it back without scanning it in. It's saved under your name.</p></Dialog>;
  }
  if (doing.kind === "extend") {
    return <Dialog title={`More time for ${tool.name}`} onClose={onClose} onSave={() => then(api.extendLoan(tool.txn_id!, new Date(due).toISOString(), note))}>
      <label className="field"><span>New due time</span><input className="input" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} required /></label>
      {noteField("Why (optional)", false)}</Dialog>;
  }
  const retire = doing.kind === "retire";
  return <Dialog title={retire ? `Retire ${tool.name}` : `${tool.name} is safe to use`} save={retire ? "Retire it" : "Put it back in use"} danger={retire} onClose={onClose}
    onSave={() => then(api.endHold(tool.asset_id, retire ? "retired" : "available", note))}>{noteField(retire ? "Why" : "What was checked or fixed")}</Dialog>;
}
