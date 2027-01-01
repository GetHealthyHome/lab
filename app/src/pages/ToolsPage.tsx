import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ErrorBanner } from "../components/Banner";
import Dialog from "../components/Dialog";
import ToolPhoto from "../components/ToolPhoto";
import * as api from "../lib/api";
import { fmtDateTime, nextAssetId } from "../lib/format";
import { shrinkPhoto, usePhotoUrls } from "../lib/photos";
import type { Tool, ToolState } from "../lib/types";
import { useLoad } from "../lib/useLoad";

const STATE: Record<ToolState, [string, string]> = {
  available: ["In", "ok"], out: ["Out", "warn"], missing: ["Missing", "bad"], quarantined: ["On hold", "bad"], retired: ["Retired", ""],
};
const SHOW = {
  all: ["All tools", (t: Tool) => t.status !== "retired"],
  untagged: ["Still need a tag", (t: Tool) => t.status !== "retired" && !t.nfc_uid],
  nophoto: ["No photo yet", (t: Tool) => t.status !== "retired" && !t.photo_path],
  retired: ["Retired", (t: Tool) => t.status === "retired"],
} as const;

const COLUMNS: [string, (t: Tool) => string | null][] = [
  ["Code", (t) => t.code], ["Asset number", (t) => t.asset_id], ["Name", (t) => t.name], ["Brand", (t) => t.brand], ["Model", (t) => t.model],
  ["Serial number", (t) => t.serial], ["Category", (t) => t.category], ["Where it lives", (t) => t.spot_id], ["Status", (t) => STATE[t.state][0]],
  ["Who has it", (t) => t.holder], ["Due back", (t) => fmtDateTime(t.due_at)], ["Tag linked", (t) => (t.nfc_uid ? "Yes" : "No")], ["Notes", (t) => t.notes],
];
/** The tool list as a spreadsheet file, header row first. */
export function toolsCsv(tools: Tool[]): string {
  const cell = (v: string | null) => {
    const s = /^[=+@\t\r]/.test(v ?? "") ? `'${v}` : v ?? ""; // Excel would run it as a formula
    return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return [COLUMNS.map(([h]) => h), ...tools.map((t) => COLUMNS.map(([, get]) => cell(get(t))))].map((r) => r.join(",")).join("\r\n");
}
function download(tools: Tool[]) {
  const url = URL.createObjectURL(new Blob(["\ufeff" + toolsCsv(tools)], { type: "text/csv" })); // the mark tells Excel it's UTF-8
  Object.assign(document.createElement("a"), { href: url, download: `lab-tools-${new Date().toLocaleDateString("en-CA")}.csv` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function ToolsPage() {
  const { data, loading, error, reload } = useLoad<Tool[]>(api.listTools, []);
  const [params, setParams] = useSearchParams();
  const show = (params.get("show") ?? "all") in SHOW ? ((params.get("show") ?? "all") as keyof typeof SHOW) : "all";
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<Tool | "new" | null>(null);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return data.filter((x) => SHOW[show][1](x) && (!t || [x.name, x.brand, x.model, x.serial, x.asset_id, x.code, x.category].some((s) => s?.toLowerCase().includes(t))));
  }, [data, q, show]);
  const photos = usePhotoUrls(shown.map((t) => t.photo_path));

  return (
    <div className="stack">
      <div className="pagehead">
        <div><h1>Tools</h1><p className="muted">{data.filter((t) => t.status !== "retired").length} tools. Tags are linked at the kiosk: pick the tool there, then tap its sticker.</p></div>
        <div className="row wrap"><button className="btn" onClick={() => download(shown)} disabled={shown.length === 0}>Export this list</button>
          <button className="btn primary" onClick={() => setEditing("new")}>Add a tool</button></div>
      </div>
      <div className="toolbar">
        <input className="input search" type="search" aria-label="Search tools" placeholder="Name, code, brand, model or serial" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="select" aria-label="Show" value={show} onChange={(e) => setParams(e.target.value === "all" ? {} : { show: e.target.value }, { replace: true })}>
          {Object.entries(SHOW).map(([k, [label, test]]) => <option key={k} value={k}>{label} ({data.filter(test).length})</option>)}
        </select>
      </div>
      <ErrorBanner error={error} />
      {loading && data.length === 0 ? <p className="muted">Loading…</p> : shown.length === 0 ? <div className="empty"><b>{data.length ? "No tools match" : "No tools yet"}</b></div> : (
        <div className="toolgrid">
          {shown.map((t) => {
            const url = t.photo_path ? photos.get(t.photo_path) : undefined;
            return (
              <button key={t.asset_id} className="toolcard" onClick={() => setEditing(t)}>
                {url ? <ToolPhoto url={url} name={t.name} /> : <span className="nophoto">{t.photo_error ? "Picture couldn't be copied" : t.photo_source_url ? "Picture on its way" : "No photo"}</span>}
                <b>{t.name} <span className="pill code">{t.code}</span></b>
                <span className="subtle">{[t.brand, t.model].filter(Boolean).join(" ") || "No model"}<br />{t.serial ? `SN ${t.serial}` : "No serial"} · {t.asset_id}</span>
                <span className="row wrap"><span className={`pill ${STATE[t.state][1]}`}>{STATE[t.state][0]}</span>
                  {t.status !== "retired" && !t.nfc_uid && <span className="pill warn">Needs a tag</span>}</span>
              </button>);
          })}
        </div>)}
      {editing && <ToolEditor tool={editing === "new" ? null : editing} all={data} photoUrl={editing !== "new" && editing.photo_path ? photos.get(editing.photo_path) : undefined}
        onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await reload(); }} />}
    </div>
  );
}

const TEXT = ["name", "brand", "model", "serial", "category", "spot_id", "notes", "photo_source_url"] as const;

function ToolEditor({ tool, all, photoUrl, onClose, onSaved }: { tool: Tool | null; all: Tool[]; photoUrl?: string; onClose: () => void; onSaved: () => Promise<void> }) {
  const [id, setId] = useState(tool?.asset_id ?? nextAssetId(all.map((t) => t.asset_id)));
  const [form, setForm] = useState(() => Object.fromEntries(TEXT.map((k) => [k, tool?.[k] ?? ""])) as Record<(typeof TEXT)[number], string>);
  const [file, setFile] = useState<File | null>(null);
  const [retired, setRetired] = useState(tool?.status === "retired");
  const [unlink, setUnlink] = useState(false);
  const [created, setCreated] = useState(false);
  const field = (k: (typeof TEXT)[number], label: string, extra: object = {}) => (
    <label className="field"><span>{label}</span><input className="input" value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} {...extra} /></label>);

  async function save() {
    const clean = Object.fromEntries(TEXT.map((k) => [k, form[k].trim() || null])) as unknown as api.ToolFields;
    // A tool on hold for damage leaves it from the dashboard, where the check is written down.
    const status = !tool || tool.status === "quarantined" ? undefined : retired ? "retired" as const : "available" as const;
    const small = file && await shrinkPhoto(file); // a bad picture stops the save before anything is written
    await api.saveTool(id.trim(), { ...clean, ...(status && { status }), ...(unlink && { nfc_uid: null }) }, !tool && !created);
    setCreated(true); // if the photo fails below, Save again updates instead of adding twice
    if (small) await api.uploadToolPhoto(id.trim(), small);
    await onSaved();
  }
  return (
    <Dialog title={tool ? tool.name : "Add a tool"} onSave={save} onClose={onClose}>
      {photoUrl && <ToolPhoto url={photoUrl} name={tool!.name} size="lg" />}
      {tool && <p>Short code <b className="pill code">{tool.code}</b> <span className="subtle">for labels and notes</span></p>}
      {field("name", "Name", { required: true })}
      <div className="grid2">{field("brand", "Brand")}{field("model", "Model number")}</div>
      <div className="grid2">{field("serial", "Serial number", { className: "input code" })}
        <label className="field"><span>Asset number</span><input className="input code" value={id} onChange={(e) => setId(e.target.value)} disabled={!!tool || created} required /></label></div>
      <div className="grid2">{field("category", "Category")}{field("spot_id", "Where it lives")}</div>
      <label className="field"><span>{photoUrl ? "Replace the photo" : "Photo"}</span><input className="input" type="file" accept="image/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
      {field("photo_source_url", "Or a picture's web address", { type: "url", pattern: "https://.+", placeholder: "https://", title: "An address starting with https://" })}
      {tool?.photo_error && <p className="subtle">The last picture couldn't be copied: {tool.photo_error}</p>}
      <label className="field"><span>Notes</span><textarea className="input" rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></label>
      {tool && (tool.nfc_uid
        ? <label className="check"><input type="checkbox" checked={unlink} onChange={(e) => setUnlink(e.target.checked)} /> Tag linked. Tick to unlink it (sticker lost or damaged)</label>
        : <p className="subtle">No tag yet. Link one at the kiosk.</p>)}
      {tool && tool.status !== "quarantined" && <label className="check"><input type="checkbox" checked={retired} onChange={(e) => setRetired(e.target.checked)} /> Retired (no longer used; its history stays)</label>}
    </Dialog>
  );
}
