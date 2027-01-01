"""The Lab Toolbox app's side of sync. Same mailbox as the Google sink (google.py), different post office: records and
photos go to the app's lab-kiosk door with this kiosk's own key, and tools, people and staff answers come back.
Chosen in sync_service.py when LAB_KIOSK_URL is set."""
import logging
import os
import sqlite3
from pathlib import Path
from typing import Any

from . import pins
from .db import tx
from .google import ALERT_STATUSES, PHOTO_FIELDS
from .sync import pending

log = logging.getLogger("lab_toolbox.sync")
TIMEOUT = 30
TOOL_COLS = ("qr_code", "name", "category", "spot_id", "status", "notes", "serial", "brand", "model",
             "needs_battery", "battery_group_id", "is_battery", "nfc_uid")


class AppError(Exception):
    pass


class AppSink:
    """Implements sync.Sink. drive_photos is reused as the "local file -> copy online" list: link holds the app's path."""

    def __init__(self, session, conn: sqlite3.Connection, url: str, key: str, photo_dir: str):
        self.http, self.conn, self.url, self.photo_dir = session, conn, url, Path(photo_dir)
        self.headers = {"x-lab-key": key}

    # -- push ---------------------------------------------------------------

    def send(self, kind: str, payload: dict[str, Any]) -> None:
        if kind == "photo":
            self._upload(payload["path"])
            return
        row = dict(payload)
        for f in PHOTO_FIELDS:
            if row.get(f):
                row[f] = self._online(row[f])
        self._post({"op": "push", "kind": kind, "payload": row})

    def report_health(self, kiosk_id: str) -> None:  # the key says which kiosk this is
        last = self.conn.execute("SELECT MAX(ts) FROM snapshots").fetchone()[0]
        self._post({"op": "push", "kind": "health", "payload": {"queue_size": pending(self.conn), "last_snapshot": last}})

    def backup_database(self, name: str) -> bool:
        """Every record is in the app's database already; /data/backups on the Pi keeps the hourly copies."""
        return False

    def _upload(self, path: str) -> None:
        if not os.path.exists(path) or self.conn.execute("SELECT 1 FROM drive_photos WHERE path = ?", (path,)).fetchone():
            return  # lost, or uploaded already and the outbox just didn't get to mark it sent
        with open(path, "rb") as f:
            r = self.http.put(self.url, params={"photo": os.path.basename(path)}, data=f.read(), headers=self.headers, timeout=TIMEOUT)
        self._remember(path, self._ok(r).json()["path"])

    def _online(self, path: str) -> str:
        row = self.conn.execute("SELECT link FROM drive_photos WHERE path = ?", (path,)).fetchone()
        return row["link"] if row else path

    def _remember(self, path: str, online: str) -> None:
        self.conn.execute("INSERT OR REPLACE INTO drive_photos (path, file_id, link) VALUES (?, ?, ?)", (path, online, online))

    # -- pull ---------------------------------------------------------------

    def pull(self) -> dict[str, int]:
        try:  # lets the website give PINs that work here
            self._post({"op": "pin_key", "key": pins._key().hex()})
        except Exception:
            log.exception("PIN key not shared; trying again at the next pull")
        d = self._post({"op": "pull"}).json()
        photos = {t["asset_id"]: p for t in d["tools"] if t.get("photo_path") and (p := self._local_photo(t["photo_path"]))}
        with tx(self.conn):  # all or none, like the Sheet pull
            if pending(self.conn):  # a sticker or PIN given while this was downloading would be overwritten
                raise AppError("something changed here during the pull; trying again")
            for t in d["tools"]:
                if t.get("spot_id"):
                    self.conn.execute("INSERT OR IGNORE INTO spots (spot_id, label) VALUES (:spot_id, :spot_id)", t)
                if t.get("battery_group_id"):
                    self.conn.execute("INSERT OR IGNORE INTO battery_groups VALUES (:battery_group_id, :battery_group_id)", t)
            self.conn.execute("UPDATE tools SET nfc_uid = NULL")  # so a sticker can move between tools in any order
            for t in d["tools"]:
                row = {c: t.get(c) for c in TOOL_COLS}
                row.update(asset_id=t["asset_id"], qr_code=t.get("qr_code") or t["asset_id"],
                           needs_battery=int(t["needs_battery"]), is_battery=int(t["is_battery"]))
                self.conn.execute(
                    f"INSERT INTO tools (asset_id, {', '.join(TOOL_COLS)}) VALUES (:asset_id, {', '.join(':' + c for c in TOOL_COLS)})"
                    f" ON CONFLICT(asset_id) DO UPDATE SET {', '.join(f'{c}=excluded.{c}' for c in TOOL_COLS)}", row)
                if t["asset_id"] in photos:
                    self.conn.execute("UPDATE tools SET photo = ? WHERE asset_id = ?", (photos[t["asset_id"]], t["asset_id"]))
            for p in d["people"]:
                self.conn.execute(
                    "INSERT INTO people (person_id, id_code, name, role, pin_hash, active, email)"
                    " VALUES (:person_id, :id_code, :name, :role, :pin_hash, :active, :email)"
                    " ON CONFLICT(person_id) DO UPDATE SET id_code=excluded.id_code, name=excluded.name, role=excluded.role,"
                    " pin_hash=excluded.pin_hash, active=excluded.active, email=excluded.email",
                    {**p, "id_code": p.get("id_code") or p["person_id"], "active": int(p["active"])})
            for k, v in d["settings"].items():
                self.conn.execute("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)", (k, str(v)))
            for a in d["alerts"]:
                if a["status"] in ALERT_STATUSES:
                    self.conn.execute("UPDATE alerts SET status = :status, resolution_note = :resolution_note WHERE alert_id = :alert_id", a)
            for r in d["returns"]:  # staff marked a tool returned; skipped when the tool has moved here since
                self.conn.execute(
                    "INSERT OR IGNORE INTO transactions (txn_id, ts, asset_id, person_id, action, session_id, kiosk_id)"
                    " SELECT :txn_id, :ts, :asset_id, :person_id, :action, :session_id, 'dashboard'"
                    " WHERE EXISTS (SELECT 1 FROM people WHERE person_id = :person_id) AND NOT EXISTS"
                    " (SELECT 1 FROM transactions WHERE asset_id = :asset_id AND datetime(ts) > datetime(:ts))", r)
            for e in d["extensions"]:  # the newest one counts, so one older than what the kiosk has is skipped
                self.conn.execute(
                    "INSERT INTO loan_extensions (txn_id, due_at, by, ts, reason) SELECT :txn_id, :due_at, :by, :ts, :reason"
                    " WHERE EXISTS (SELECT 1 FROM transactions WHERE txn_id = :txn_id) AND NOT EXISTS"
                    " (SELECT 1 FROM loan_extensions WHERE txn_id = :txn_id AND datetime(ts) >= datetime(:ts))", e)
        return {k: len(d[k]) for k in ("tools", "people", "alerts", "returns", "extensions")}

    def _local_photo(self, online: str) -> str | None:
        """This Pi's copy of a tool photo, downloaded once, so the picture shows with the internet down."""
        row = self.conn.execute("SELECT path FROM drive_photos WHERE link = ?", (online,)).fetchone()
        if row and os.path.isfile(row["path"]):
            return row["path"]
        path = self.photo_dir / "tools" / os.path.basename(online)
        try:
            r = self._ok(self.http.get(self.url, params={"photo": online}, headers=self.headers, timeout=TIMEOUT))
            path.parent.mkdir(parents=True, exist_ok=True)
            part = path.with_suffix(".part")
            part.write_bytes(r.content)
            part.replace(path)  # never half a picture on screen
        except Exception:  # one missing picture must not hold up the tool list; the next pull tries again
            log.exception("tool photo not downloaded: %s", online)
            return None
        self._remember(str(path), online)
        return str(path)

    # -- http ---------------------------------------------------------------

    def _post(self, body: dict):
        return self._ok(self.http.post(self.url, json=body, headers=self.headers, timeout=TIMEOUT))

    @staticmethod
    def _ok(r):
        if r.status_code >= 300:
            raise AppError(f"HTTP {r.status_code}: {r.text[:300]}")
        return r
