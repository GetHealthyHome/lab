"""Sync service: its own process (systemd), so a slow network never touches the scan screen.

With LAB_KIOSK_URL and LAB_KIOSK_KEY set it talks to the Lab Toolbox app (app_sink.py); otherwise to Google, as below.

Every PUSH_SECONDS it drains the outbox to Google; every PULL_SECONDS it copies tools, spots and people down.
Run: KIOSK_DB=kiosk.db GOOGLE_KEY_FILE=/data/key.json SHEET_ID=... DRIVE_FOLDER_ID=... python -m lab_toolbox.sync_service
Without a Shared Drive, run lab_toolbox.drive_login once: photos then go up under that person's sign-in.
With that sign-in it also copies the whole database to Drive once a day, just after midnight (seven rotating files).
"""
import logging
import os
import time
from datetime import datetime

from . import db, sync
from .app_sink import AppSink
from .google import GoogleSink

log = logging.getLogger("lab_toolbox.sync")

PUSH_SECONDS = 30   # PRD: the queue syncs within 5 minutes of reconnecting
PULL_SECONDS = 120  # a PIN given on the website works about this soon


def run_once(conn, sink, do_pull: bool, kiosk_id: str = "gate-1") -> bool:
    """One round. Returns True if it pulled."""
    while (n := sync.sync_once(conn, sink)) == 100:  # full batch: keep going until the backlog is gone
        log.info("sent %d", n)
    sink.report_health(kiosk_id)
    if not do_pull:
        return False
    if sync.pending(conn):  # a change of ours not in the Sheet yet would be overwritten by the Sheet's old copy
        log.info("pull waits: %d item(s) still to send", sync.pending(conn))
        return False
    log.info("pulled %s", sink.pull())
    return True


def make_sink(conn):
    if url := os.environ.get("LAB_KIOSK_URL"):
        import requests

        return AppSink(requests.Session(), conn, url, os.environ["LAB_KIOSK_KEY"], os.environ.get("PHOTO_DIR", "photos"))
    return GoogleSink.from_service_account(
        os.environ["GOOGLE_KEY_FILE"], conn, os.environ["SHEET_ID"], os.environ.get("DRIVE_FOLDER_ID", ""),
        os.environ.get("GOOGLE_USER_FILE", "/data/google-user.json"),
    )


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    conn = db.connect(os.environ.get("KIOSK_DB", "kiosk.db"))
    sink = make_sink(conn)
    last_pull = 0.0
    backup_day, backup_retry = None, 0.0
    while True:
        today = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")[datetime.now().weekday()]  # kiosk local time
        if today != backup_day and time.monotonic() >= backup_retry:
            try:
                if sink.backup_database(f"kiosk-{today}.db"):
                    log.info("database copied to Drive as kiosk-%s.db", today)
                backup_day = today
            except Exception:  # must never hold up the Sheet sync below
                log.exception("database copy to Drive failed; trying again in an hour")
                backup_retry = time.monotonic() + 3600
        do_pull = time.monotonic() - last_pull >= PULL_SECONDS
        try:
            if run_once(conn, sink, do_pull, os.environ.get("KIOSK_ID", "gate-1")):
                last_pull = time.monotonic()
        except Exception:  # offline or the other end hiccuped: the outbox keeps everything, try again next round
            log.exception("sync round failed (%d still queued)", sync.pending(conn))
        time.sleep(PUSH_SECONDS)


if __name__ == "__main__":
    main()
