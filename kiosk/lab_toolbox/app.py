"""Kiosk web service. The screen (whatever it ends up looking like) only talks to this JSON API.

Run: KIOSK_DB=kiosk.db uvicorn lab_toolbox.app:app
"""
import asyncio
import logging
import os
import time
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import db, sync
from .db import now_iso, setting
from .hardware import Backlight, Buzzer, I2sSpeaker
from .reader import Debouncer, Watcher
from . import loans
from .sessions import Kiosk, Rejected, kits_view

log = logging.getLogger(__name__)
QR_SECONDS = 60  # how long "Scan QR code instead" keeps the camera reading labels
DIM_AFTER_SECONDS = 300  # after closing time the screen dims once nobody has touched or scanned for this long
OFF_AFTER_SECONDS = 1800  # at any hour the screen goes dark after this long, so the picture doesn't burn in
STATIC = Path(__file__).parent / "static"


class ScanBody(BaseModel):
    code: str


class ModeBody(BaseModel):
    action: str  # "out" | "in" | "instructor"


class PinBody(BaseModel):
    pin: str


class AssetBody(BaseModel):
    asset_id: str


class KitBody(BaseModel):
    kit_id: str
    missing: list[str] = []


class DamageBody(BaseModel):
    asset_id: str  # asset number or label code
    severity: str  # minor | needs_inspection | safety_hazard
    tags: list[str] = []
    notes: str = ""
    photo: bool = True


class ProblemBody(BaseModel):
    asset_id: str
    notes: str = ""


class LabelBody(BaseModel):
    asset_id: str
    condition: str  # Faded | Scratched | Peeling | Torn


class ForBody(BaseModel):
    person_id: str
    action: str = "out"


class PersonBody(BaseModel):
    person_id: str


class ExtendBody(BaseModel):
    asset_id: str
    due_at: str  # ISO date-time; no zone means kiosk local time
    reason: str = ""


class ClearBody(BaseModel):
    asset_id: str
    note: str


def create_app(kiosk: Kiosk | None = None, camera=None, buzzer: Buzzer | None = None,
               backlight: Backlight | None = None, nfc=None) -> FastAPI:
    """camera: anything with frame() and capture() (see hardware.PiGateCamera). nfc: anything with read() (see
    nfc.Rc522Reader). With them, the app reads tool codes itself."""

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if app.state.kiosk is None:
            conn = db.connect(os.environ.get("KIOSK_DB", "kiosk.db"))
            app.state.kiosk = Kiosk(conn, os.environ.get("KIOSK_ID", "gate-1"))
        cam = camera
        if cam is None and os.environ.get("GATE_CAMERA") == "pi":
            from .hardware import PiGateCamera

            try:
                cam = PiGateCamera(os.environ.get("PHOTO_DIR", "photos"))
            except Exception:  # unplugged or loose ribbon: keep the screen and dashboard sync working without it
                log.exception("gate camera not available; running without it")
        pin = os.environ.get("BUZZER_PIN")
        try:
            app.state.buzzer = buzzer or (I2sSpeaker() if pin == "i2s" else Buzzer(int(pin) if pin else None))
        except Exception:
            log.exception("buzzer not available; running silent")
            app.state.buzzer = Buzzer(None)
        app.state.backlight = backlight or Backlight()
        app.state.last_touch = time.monotonic()
        app.state.last_saved = None
        app.state.last_event = None
        app.state.qr_until = 0.0
        tasks = [asyncio.create_task(_idle_loop(app))]
        if cam is not None:
            app.state.kiosk.camera = cam
            tasks.append(asyncio.create_task(_scan_loop(app, cam)))
        if nfc is not None or os.environ.get("NFC_READER"):
            try:
                if nfc is None:
                    from .nfc import Rc522Reader

                    reader = Rc522Reader()
                else:
                    reader = nfc
                tasks.append(asyncio.create_task(_nfc_loop(app, reader)))
            except Exception:  # unwired or I2C off: the QR fallback still works
                log.exception("NFC reader not available; running without it")
        yield
        for t in tasks:
            t.cancel()

    app = FastAPI(title="Lab Toolbox kiosk", lifespan=lifespan)
    app.state.kiosk = kiosk

    @app.exception_handler(Rejected)
    async def rejected(_: Request, e: Rejected):
        # kind lets the screen pick the right look: rejected (red), wrong_battery (amber), locked (lock screen)
        return JSONResponse({"reason": e.reason, "kind": e.sound, **e.details}, status_code=409)

    def k(request: Request) -> Kiosk:
        return request.app.state.kiosk

    @app.post("/api/wake")
    async def wake(request: Request):
        """The screen calls this on every touch, so a dim or dark screen brightens."""
        request.app.state.last_touch = time.monotonic()
        dim_tick(request.app, datetime.now(timezone.utc), time.monotonic())  # now, not at the next one-second tick
        return {}

    @app.get("/")
    async def screen():
        return FileResponse(STATIC / "index.html")

    app.mount("/static", StaticFiles(directory=STATIC), name="static")  # lab-mark.png, or a logo.png override

    @app.get("/api/session")
    async def get_session(request: Request):
        kiosk = k(request)
        s = kiosk.session
        return {
            "session": s and {"id": s.id, "action": s.action, "person": s.person["name"], "items": s.items,
                              "kits": _kits_named(kiosk, s),
                              "started_by": s.override_by and s.override_by["name"],
                              # K12: which batteries fit each tool still waiting for one, and where the charged ones sit
                              "battery_options": {i["asset_id"]: kiosk._battery_options(i["needs_battery"])
                                                  for i in s.items if i.get("needs_battery") and not i.get("battery")}},
            **kiosk.state(),
            "seconds_left": kiosk.seconds_left(),
            "idle_timeout": kiosk.idle_timeout,
            "theme": "light" if setting(kiosk.conn, "screen_theme", "dark") == "light" else "dark",  # dashboard Settings
            # set when the idle timer saved a session, so the screen can still show the summary
            "auto_saved": request.app.state.last_saved,
            # latest camera scan result, so the screen can flash green or red; `seq` changes on each one
            "last_event": request.app.state.last_event,
            "asleep": asleep(request.app, time.monotonic()),  # the page goes black, for screens with no backlight control
            "qr": request.app.state.qr_until > time.monotonic(),  # camera reading printed labels right now
        }

    @app.post("/api/mode")
    async def mode(body: ModeBody, request: Request):
        """The screen's Check out / Return / Instructor buttons: what the next PIN does."""
        if body.action not in ("out", "in", "instructor"):
            raise Rejected("Choose Check out or Return")
        k(request).next_action = body.action
        return {"next_action": body.action}

    @app.post("/api/code")
    async def code(body: ScanBody, request: Request):
        """Same path as an NFC tap or camera scan (with sound); also takes a USB barcode scanner's input."""
        return handle_code(request.app, body.code)

    @app.post("/api/qr")
    async def qr(request: Request):
        """The "Scan QR code instead" button: the gate camera reads printed labels for the next minute."""
        request.app.state.qr_until = time.monotonic() + QR_SECONDS
        return {"seconds": QR_SECONDS}

    @app.post("/api/session/scan")
    async def scan(body: ScanBody, request: Request):
        return k(request).scan(body.code)

    @app.post("/api/pin")
    async def pin(body: PinBody, request: Request):
        """PIN login: starts the Check out / Return session, or logs an instructor in."""
        request.app.state.last_saved = None
        return sounded(request.app, lambda: k(request).login(body.pin))

    @app.post("/api/session/remove")
    async def remove(body: AssetBody, request: Request):
        return k(request).remove(body.asset_id)

    @app.post("/api/session/kit")
    async def confirm_kit(body: KitBody, request: Request):
        """K13 return: confirm the kit's pieces; `missing` lists the ones that aren't back (standard kits)."""
        return k(request).confirm_kit(body.kit_id, body.missing)

    @app.post("/api/damage")
    async def damage(body: DamageBody, request: Request):
        return k(request).report_damage(body.asset_id, body.severity, body.tags, body.notes, body.photo)

    @app.post("/api/problem")
    async def problem(body: ProblemBody, request: Request):
        """K8: tool not in its spot."""
        return k(request).report_missing_from_spot(body.asset_id, body.notes)

    @app.post("/api/label")
    async def label(body: LabelBody, request: Request):
        return k(request).flag_label(body.asset_id, body.condition)

    @app.get("/api/tools")
    async def tools(request: Request, q: str = "", untagged: bool = False):
        """Pick a tool by name (for reports and worn labels, when the label won't scan). untagged: no NFC sticker yet."""
        like = f"%{q.strip()}%"
        rows = k(request).conn.execute(
            "SELECT asset_id, name, state, spot_id, brand, model, serial FROM tool_state WHERE state != 'retired'"
            " AND (name LIKE ? OR asset_id LIKE ?) AND (NOT ? OR nfc_uid IS NULL) ORDER BY name LIMIT ?",
            (like, like, untagged, 500 if untagged else 50)).fetchall()
        return [dict(r) for r in rows]

    @app.get("/api/loans")
    async def get_loans(request: Request, person_id: str | None = None):
        """K16: tools out with due times; `overdue` ones show red."""
        kiosk = k(request)
        return loans.loans(kiosk.conn, kiosk.wall(), person_id)

    # -- instructor mode (K7, K14, K16, K17) --------------------------------

    @app.get("/api/instructor/people")
    async def people(request: Request, q: str = ""):
        return k(request).find_people(q)

    @app.post("/api/instructor/start")
    async def start_for(body: ForBody, request: Request):
        request.app.state.last_saved = None
        return k(request).start_for(body.person_id, body.action)

    @app.post("/api/instructor/manual")
    async def manual(body: AssetBody, request: Request):
        return sounded(request.app, lambda: k(request).add_by_asset(body.asset_id))

    @app.post("/api/instructor/pin")
    async def give_pin(body: PersonBody, request: Request):
        """A new random PIN for this person, shown once on screen."""
        return k(request).assign_pin(body.person_id)

    @app.post("/api/instructor/link_tag")
    async def link_tag(body: AssetBody, request: Request):
        """The next NFC sticker tapped becomes this tool's."""
        return k(request).link_tag(body.asset_id)

    @app.post("/api/instructor/link_cancel")
    async def link_cancel(request: Request):
        k(request).link_for = None

    @app.post("/api/instructor/extend")
    async def extend(body: ExtendBody, request: Request):
        return k(request).extend(body.asset_id, body.due_at, body.reason)

    @app.post("/api/instructor/clear")
    async def clear(body: ClearBody, request: Request):
        return k(request).clear_quarantine(body.asset_id, body.note)

    @app.post("/api/instructor/tool_photo")
    async def tool_photo(body: AssetBody, request: Request):
        return k(request).take_tool_photo(body.asset_id)

    @app.get("/api/photos")
    async def photos(request: Request):
        """Tools with a photo on this Pi, {asset_id: version}; the screen only asks for these, so no 404s."""
        rows = k(request).conn.execute("SELECT asset_id, photo FROM tools WHERE photo IS NOT NULL").fetchall()
        return {r["asset_id"]: int(os.path.getmtime(r["photo"])) for r in rows if os.path.isfile(r["photo"])}

    @app.get("/api/tools/{asset_id}/photo")
    async def tool_photo_file(asset_id: str, request: Request):
        row = k(request).conn.execute("SELECT photo FROM tools WHERE asset_id = ?", (asset_id,)).fetchone()
        if not row or not row["photo"] or not os.path.isfile(row["photo"]):
            return JSONResponse({"reason": "No photo"}, status_code=404)
        return FileResponse(row["photo"])

    @app.post("/api/instructor/logout")
    async def logout(request: Request):
        k(request).logout_instructor()
        return {"ok": True}

    @app.post("/api/session/finish")
    async def finish(request: Request):
        saved = k(request).finish()  # refuses while a battery or kit check is unfinished (reason on screen)
        if saved["items"]:
            request.app.state.buzzer.play("saved")
        return saved

    @app.delete("/api/session")
    async def cancel(request: Request):
        k(request).cancel()
        return {"ok": True}

    @app.get("/api/health")
    async def health(request: Request):
        conn = k(request).conn
        last_snapshot = conn.execute("SELECT MAX(ts) FROM snapshots").fetchone()[0]  # D8
        return {"kiosk_id": k(request).kiosk_id, "sync_pending": sync.pending(conn), "last_snapshot": last_snapshot}

    return app


def _kits_named(kiosk: Kiosk, s) -> list[dict]:
    """kits_view plus piece names, so the screen can list what still has to come back (K13)."""
    kits = kits_view(s)
    ids = sorted({a for k in kits for a in k["waiting_for"]})
    names = dict(kiosk.conn.execute(f"SELECT asset_id, name FROM tools WHERE asset_id IN ({','.join('?' * len(ids))})",
                                    ids).fetchall()) if ids else {}
    for k in kits:
        k["waiting"] = [{"asset_id": a, "name": names.get(a, a)} for a in k["waiting_for"]]
    return kits


def handle_code(app: FastAPI, code: str) -> dict:
    """K1 feedback: every code gets a sound and an event the screen can show. Refusals still raise Rejected."""
    return sounded(app, lambda: app.state.kiosk.handle(code))


def sounded(app: FastAPI, act) -> dict:
    """Run one kiosk action with the PRD's feedback: a sound plus an event (`kind` picks the look)."""
    app.state.last_touch = time.monotonic()  # a code held up to the camera wakes the screen too
    seq = (app.state.last_event or {"seq": 0})["seq"] + 1
    try:
        result = act()
    except Rejected as e:
        app.state.buzzer.play(e.sound)
        app.state.last_event = {"seq": seq, "ok": False, "kind": e.sound, "text": e.reason, "at": now_iso(), **e.details}
        raise
    app.state.buzzer.play("accepted")
    app.state.last_event = {"seq": seq, "ok": True, "kind": "accepted", "text": _say(result), "at": now_iso(),
                            "asset_id": result.get("asset_id")}  # the screen shows this tool's picture
    if "person" in result and "action" in result:  # a PIN just started a session: the screen plays the welcome
        app.state.last_event["welcome"] = {"name": result["person"].split()[0], "action": result["action"]}
    return result


def _say(r: dict) -> str:
    if "instructor" in r:
        return f"Instructor mode: {r['instructor']}"
    if "link" in r:
        return f"Tap the new sticker on {r['link']}" if r.get("waiting") else f"Sticker linked to {r['link']}"
    if "person" in r and "id" in r:
        return f"Hi, {r['person']}"
    if "pieces" in r:
        return f"Added {r['name']}"
    if r.get("battery_needed"):
        return f"Added {r['name']}. Now scan a {r['battery_needed']['group']} battery"
    if r.get("paired_to"):
        return f"Battery paired with {r['paired_to']}"
    return f"Added {r.get('name', '')}".strip()


async def _scan_loop(app: FastAPI, camera):
    """Grab and decode on a worker thread; handle codes here on the event loop, so the Kiosk is only touched from one thread."""
    watcher = Watcher()
    while True:
        if app.state.qr_until < time.monotonic():  # NFC is the normal way; printed labels only after the button
            await asyncio.sleep(0.5)
            continue
        try:
            frame = await asyncio.to_thread(camera.frame)
            codes = await asyncio.to_thread(watcher.feed, frame)
        except Exception:  # a camera glitch must not kill scanning for the rest of the day
            log.exception("gate camera read failed")
            await asyncio.sleep(1)
            continue
        for c in codes:
            try:
                handle_code(app, c)
            except Rejected:
                pass  # already shown and buzzed
        await asyncio.sleep(watcher.pause())


async def _nfc_loop(app: FastAPI, reader):
    """Wait for a sticker on a worker thread; handle it here, like the camera loop. A sticker left on the reader counts once."""
    debouncer = Debouncer()
    while True:
        try:
            uid = await asyncio.to_thread(reader.read)
        except Exception:  # a loose wire must not stop NFC for the rest of the day
            log.exception("NFC read failed")
            await asyncio.sleep(1)
            continue
        for c in debouncer.feed([uid] if uid else []):
            try:
                handle_code(app, c)
            except Rejected:
                pass  # already shown and buzzed


async def _idle_loop(app: FastAPI):
    while True:
        await asyncio.sleep(1)
        saved = app.state.kiosk.expire_idle()
        if saved:
            app.state.last_saved = saved
            if saved["items"]:
                app.state.buzzer.play("saved")
        try:
            dim_tick(app, datetime.now(timezone.utc), time.monotonic())
        except Exception:  # dimming is a nicety: it must never stop the idle timer above
            log.exception("screen dimming failed")


def asleep(app: FastAPI, mono: float) -> bool:
    return app.state.kiosk.session is None and mono - app.state.last_touch >= OFF_AFTER_SECONDS


def dim_tick(app: FastAPI, now: datetime, mono: float) -> None:
    """Dark after 30 unused minutes, dim sooner than that after closing time (issue #29); any touch or scan brightens it."""
    kiosk = app.state.kiosk
    busy = kiosk.session is not None or mono - app.state.last_touch < DIM_AFTER_SECONDS
    app.state.backlight.set(0 if asleep(app, mono) else 10 if not busy and loans.closed(kiosk.conn, now) else 100)


app = create_app()
