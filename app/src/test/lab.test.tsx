import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dueEmails, type LabData } from "../../../supabase/functions/_shared/emails";

const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock("../lib/auth", () => ({ useAuth: () => auth.value }));
vi.mock("../lib/api", () => ({
  listTools: vi.fn(async () => TOOLS), listPeople: vi.fn(async () => []), listOpenAlerts: vi.fn(async () => []), listOpenDamage: vi.fn(async () => []),
  listKiosks: vi.fn(async () => []), lastCheck: vi.fn(async () => null), signPhotoUrls: vi.fn(async (paths: string[]) => Object.fromEntries(paths.map((p) => [p, `https://signed.test/${p}`]))),
  listHistory: vi.fn(async () => [
    { txn_id: "a", ts: "2027-01-04T14:00:00Z", asset_id: "HHA-002", person_id: "S-2", action: "out", override_by: null, kiosk_id: "gate-1", gate_photo: "kiosk/gate-1/a.jpg" },
    { txn_id: "b", ts: "2027-01-04T13:00:00Z", asset_id: "HHA-003", person_id: "S-3", action: "in", override_by: "Ana", kiosk_id: "dashboard", gate_photo: null }]),
  recordReturn: vi.fn(async () => {}), saveTool: vi.fn(async () => {}), uploadToolPhoto: vi.fn(async () => "p"), signCheck: vi.fn(async () => {}),
}));
import App from "../App";
import * as api from "../lib/api";
import { toolsCsv } from "../pages/ToolsPage";
import { nextAssetId, nextPersonId } from "../lib/format";
import type { Tool } from "../lib/types";
import { settingsProblem } from "../pages/SettingsPage";

const tool = (id: string, more: Partial<Tool> = {}): Tool => ({
  asset_id: id, qr_code: null, name: `Tool ${id}`, category: null, brand: null, model: null, serial: null, spot_id: null, status: "available", notes: null,
  nfc_uid: "04AA" + id, photo_path: null, photo_source_url: null, photo_error: null, state: "available", txn_id: null, holder_id: null, holder: null,
  out_since: null, due_at: null, overdue: false, ...more });
const TOOLS = [
  tool("HHA-001", { nfc_uid: null }),
  tool("HHA-002", { state: "out", txn_id: "t2", holder: "Ana", holder_id: "S-2", out_since: "2027-01-04T14:00:00Z", due_at: "2027-01-04T15:00:00Z" }),
  tool("HHA-003", { state: "out", txn_id: "t3", holder: "Sam", holder_id: "S-3", out_since: "2027-01-04T12:00:00Z", due_at: "2027-01-04T16:00:00Z", overdue: true }),
];
const show = (path: string) => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
const signedIn = { loading: false, session: { user: { id: "u", email: "a@example.com" } }, role: "staff", error: null, signOut: vi.fn() };
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("the app", () => {
  it("shows nothing to a login that isn't on the access list", async () => {
    auth.value = { ...signedIn, role: null };
    show("/dashboard");
    expect(screen.getByText("No access")).toBeTruthy();
    expect(api.listTools).not.toHaveBeenCalled();
  });

  it("lists what's out with overdue first, and records a return", async () => {
    auth.value = signedIn;
    show("/dashboard");
    const rows = within(await screen.findByRole("region", { name: "Out now" })).getAllByRole("row").slice(1);
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining("Sam"), expect.stringContaining("Ana")]);
    expect(within(rows[0]).getByText("Overdue")).toBeTruthy();
    fireEvent.click(within(rows[0]).getByText("It's back"));
    fireEvent.click(screen.getByRole("button", { name: "Record the return" }));
    await waitFor(() => expect(api.recordReturn).toHaveBeenCalledWith("HHA-003"));
  });

  it("filters to tools that still need a tag and adds one with the next number", async () => {
    auth.value = signedIn;
    show("/tools?show=untagged");
    expect(await screen.findByText("Tool HHA-001")).toBeTruthy();
    expect(screen.queryByText("Tool HHA-002")).toBeNull();
    fireEvent.click(screen.getByText("Add a tool"));
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: " Gauge " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(api.saveTool).toHaveBeenCalledWith("HHA-004", expect.objectContaining({ name: "Gauge", serial: null }), true));
  });

  it("signs the nightly check with only the surprises", async () => {
    auth.value = signedIn;
    show("/check");
    fireEvent.click(await screen.findByLabelText("Tool HHA-001 is not right"));
    fireEvent.change(screen.getByLabelText("What's wrong with Tool HHA-001"), { target: { value: "Gone" } });
    fireEvent.click(screen.getByText("Sign off: 2 right, 1 not"));
    await waitFor(() => expect(api.signCheck).toHaveBeenCalledWith(2, [{ asset_id: "HHA-001", name: "Tool HHA-001", note: "Gone" }]));
  });

  it("shows the checkout camera's photo in the history, full size on click", async () => {
    auth.value = signedIn;
    show("/history");
    const img = await screen.findByAltText("Photo of S-2 at the kiosk");
    expect(img.closest("a")!.href).toBe("https://signed.test/kiosk/gate-1/a.jpg");
    expect(screen.getAllByRole("img")).toHaveLength(1);
  });

  it("explains itself, with every link going to a real page", async () => {
    auth.value = signedIn;
    show("/help");
    const help = (await screen.findByRole("heading", { name: "How it works" })).closest(".help") as HTMLElement;
    const menu = new Set(within(screen.getByRole("navigation")).getAllByRole("link").map((a) => a.getAttribute("href")));
    for (const a of help.querySelectorAll("a")) expect(menu).toContain(a.getAttribute("href"));
    expect(screen.getByText("How do I add a student?")).toBeTruthy();
  });
});

it("exports the tool list with a header row", () => {
  const [head, row] = toolsCsv([tool("HHA-001", { name: 'Level, 24"', notes: "=1+1" })]).split("\r\n");
  expect(head).toMatch(/^Asset number,Name,Brand,/);
  expect(row).toMatch(/^HHA-001,"Level, 24""",/);
  expect(row).toMatch(/,'=1\+1$/);
});

it("numbers the next tool after the highest one in use", () => {
  expect(nextAssetId([])).toBe("HHA-001");
  expect(nextAssetId(["HHA-009", "HHA-040", "odd"])).toBe("HHA-041");
});

it("numbers students and staff separately, after the highest one in use", () => {
  expect(nextPersonId("student", ["P-1"])).toBe("S-101");
  expect(nextPersonId("student", ["S-101", "S-105", "P-900", "odd"])).toBe("S-106");
  expect(nextPersonId("instructor", ["S-101"])).toBe("P-1");
  expect(nextPersonId("supervisor", ["P-9", "P-10", "S-101"])).toBe("P-11");
});

it("refuses a mistyped address and emails with nobody to send to", () => {
  const s = { alert_email: "", digest_email: "", emails_on: "no" };
  expect(settingsProblem(s)).toBeNull();
  expect(settingsProblem({ ...s, emails_on: "yes" })).toMatch(/at least one/);
  expect(settingsProblem({ ...s, alert_email: "a@b.com, nope" })).toMatch(/nope/);
});

describe("emails", () => {
  const monday7 = new Date("2027-01-04T12:10:00Z"); // 7:10 AM in New York, this lab's chosen hour
  const data = (settings: Record<string, string> = {}, sent: string[] = []): LabData => ({
    tools: TOOLS, sent, people: [{ person_id: "S-2", name: "Ana <b>" }], last_used: null, last_sync: null,
    alerts: [{ alert_id: "a1", type: "missing_tool", status: "open", opened: "", asset_id: "HHA-001", last_person_id: "S-2", details: null }],
    settings: { emails_on: "yes", alert_email: "i@example.com", digest_email: "m@example.com", digest_hour: "7", ...settings },
  });
  const keys = (d: LabData, at = monday7) => dueEmails(d, at, "https://x.example").map((e) => e.key);
  const late = "overdue:t3:2027-01-04T16:00:00Z";

  it("sends nothing while switched off", () => expect(keys(data({ emails_on: "no" }))).toEqual([]));
  it("sends each overdue tool, missing tool and nightly once", () => {
    expect(keys(data())).toEqual([late, "missing:a1", "digest:2027-01-04"]);
    expect(keys(data({}, [late, "missing:a1", "digest:2027-01-04"]))).toEqual([]);
  });
  const night = (d: Partial<LabData>, at = monday7) => dueEmails({ ...data({ alert_email: "" }), tools: [], alerts: [], ...d }, at, "https://x.example").map((e) => e.subject);
  const used = { last_used: "2027-01-04T10:00:00Z" };
  it("sends the nightly email only at its hour, on days the lab was used or something is missing", () => {
    expect(night(used)).toEqual(["All tools returned"]);
    expect(night(used, new Date("2027-01-04T13:10:00Z"))).toEqual([]);
    expect(night({ last_used: "2027-01-04T04:30:00Z" })).toEqual([]); // 11:30 PM the day before
    expect(night({ last_used: "2027-07-04T12:00:00Z" }, new Date("2027-07-04T11:10:00Z"))).toEqual(["All tools returned"]); // Sunday, summer time
    expect(night({ alerts: data().alerts, tools: TOOLS })).toHaveLength(1);
  });
  it("says in the subject what is missing, and in the body who had it", () => {
    const late = TOOLS.filter((t) => t.overdue);
    expect(night({ tools: late })).toEqual([`Tool missing: ${late[0].name}`]);
    expect(night({ tools: late, alerts: data().alerts })).toEqual(["2 tools missing"]);
    expect(night({ tools: late, alerts: [{ ...data().alerts[0], asset_id: late[0].asset_id }] })).toEqual([`Tool missing: ${late[0].name}`]); // counted once
    expect(night({ ...used, tools: [{ ...late[0], overdue: false }] })).toEqual(["All tools returned, except 1 not due yet"]);
    expect(dueEmails({ ...data({ alert_email: "" }), tools: late, alerts: [] }, monday7, "u")[0].html).toContain(`Checked out by <b>${late[0].holder}</b>`);
  });
  it("never lets a name put code in an email", () => expect(dueEmails(data(), monday7, "u")[1].html).toContain("Ana &lt;b&gt;"));
});
