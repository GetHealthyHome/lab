"""AppSink against a fake app door: what it sends, and what it does with what comes back."""
import json

import pytest

from lab_toolbox import sync
from lab_toolbox.app_sink import AppSink
from lab_toolbox.sessions import Kiosk
from lab_toolbox.sync_service import run_once


class Resp:
    def __init__(self, body=None, status=200, content=b""):
        self.status_code, self._body, self.content, self.text = status, body, content, json.dumps(body)

    def json(self):
        return self._body


class FakeApp:
    def __init__(self, **pull):
        self.pushed, self.photos, self.gets = [], {}, 0
        self.answer = {"tools": [], "people": [], "settings": {}, "alerts": [], "returns": [], "extensions": [], **pull}

    def post(self, url, json, headers, timeout):
        assert headers == {"x-lab-key": "k"}
        if json["op"] == "pin_key":
            self.pin_key = bytes.fromhex(json["key"])
            return Resp({"ok": True})
        if json["op"] == "pull":
            return Resp(self.answer)
        self.pushed.append((json["kind"], json["payload"]))
        return Resp({"ok": True})

    def put(self, url, params, data, headers, timeout):
        path = f"kiosk/gate-1/{params['photo']}"
        self.photos[path] = data
        return Resp({"path": path})

    def get(self, url, params, headers, timeout):
        self.gets += 1
        data = self.photos.get(params["photo"])
        return Resp(content=data) if data else Resp({"error": "gone"}, 500)


def tool(asset_id, **kw):
    return {"asset_id": asset_id, "qr_code": None, "name": asset_id, "category": None, "brand": None, "model": None, "serial": None,
            "spot_id": None, "status": "available", "notes": None, "nfc_uid": None, "photo_path": None, "needs_battery": False,
            "battery_group_id": None, "is_battery": False, **kw}


@pytest.fixture
def make(conn, tmp_path):
    return lambda app: AppSink(app, conn, "https://app.test", "k", str(tmp_path / "photos"))


def test_photo_goes_up_first_and_the_record_points_at_it(conn, make, tmp_path):
    app, pic = FakeApp(), tmp_path / "gate-1.jpg"
    pic.write_bytes(b"jpg")
    sync.enqueue(conn, "photo", {"path": str(pic)})
    sync.enqueue(conn, "transaction", {"txn_id": "t1", "gate_photo": str(pic)})
    run_once(conn, make(app), do_pull=False)
    assert app.photos == {"kiosk/gate-1/gate-1.jpg": b"jpg"} and not pic.exists()
    assert app.pushed[0] == ("transaction", {"txn_id": "t1", "gate_photo": "kiosk/gate-1/gate-1.jpg"})
    assert app.pushed[1][0] == "health" and app.pushed[1][1]["queue_size"] == 0


def test_pull_brings_tools_people_and_pictures_kept_for_offline(conn, make):
    app = FakeApp(tools=[tool("HHA-9", name="Crimper", serial="S1", spot_id="Shelf 4", nfc_uid="04BB", photo_path="tools/a.jpg"),
                         tool("HHA-8", photo_path="tools/gone.jpg")],
                  people=[{"person_id": "P-7", "id_code": None, "name": "Lee", "role": "student", "pin_hash": None, "active": True, "email": None}],
                  settings={"due_time": "16:00"})
    app.photos["tools/a.jpg"] = b"pic"
    sink = make(app)
    sink.pull()
    row = conn.execute("SELECT * FROM tools WHERE asset_id = 'HHA-9'").fetchone()
    assert (row["qr_code"], row["serial"], row["nfc_uid"]) == ("HHA-9", "S1", "04BB")
    assert open(row["photo"], "rb").read() == b"pic"
    assert conn.execute("SELECT photo FROM tools WHERE asset_id = 'HHA-8'").fetchone()[0] is None  # missing picture, tool still there
    assert conn.execute("SELECT active FROM people WHERE person_id = 'P-7'").fetchone()[0] == 1
    app.gets = 0
    sink.pull()
    assert app.gets == 1  # only the missing one is asked for again


def test_a_sticker_can_swap_tools(conn, make):
    app = FakeApp(tools=[tool("A", nfc_uid="1"), tool("B", nfc_uid="2")])
    sink = make(app)
    sink.pull()
    app.answer["tools"] = [tool("A", nfc_uid="2"), tool("B", nfc_uid="1")]
    sink.pull()
    assert [tuple(r) for r in conn.execute("SELECT asset_id, nfc_uid FROM tools WHERE asset_id IN ('A', 'B')")] == [("A", "2"), ("B", "1")]


def test_a_sticker_linked_during_the_pull_is_not_lost(conn, make):
    app = FakeApp(tools=[tool("HHA-0001")])
    sink, real = make(app), app.post

    def slow(*a, **kw):
        if kw["json"]["op"] == "pull":
            conn.execute("UPDATE tools SET nfc_uid = '04CC' WHERE asset_id = 'HHA-0001'")
            sync.enqueue(conn, "tool", {"asset_id": "HHA-0001", "nfc_uid": "04CC"})
        return real(*a, **kw)

    app.post = slow
    with pytest.raises(Exception, match="trying again"):
        sink.pull()
    assert conn.execute("SELECT nfc_uid FROM tools WHERE asset_id = 'HHA-0001'").fetchone()[0] == "04CC"


def test_staff_returns_and_due_times_come_down_once_and_never_undo_newer_ones(conn, make):
    k = Kiosk(conn, "gate-1")
    k.start("ID-1001", "out")
    k.scan("T-0001")
    k.finish()
    txn = conn.execute("SELECT * FROM transactions").fetchone()
    ext = lambda ts, due: {"txn_id": txn["txn_id"], "due_at": due, "by": "x", "ts": ts, "reason": None}
    ret = {"txn_id": "r1", "ts": "2099-01-01T00:00:00+00:00", "asset_id": "HHA-0001", "person_id": "P-1", "action": "in", "session_id": "s"}
    app = FakeApp(extensions=[ext("2098-01-02T00:00:00+00:00", "new"), ext("2098-01-01T00:00:00.5+00:00", "old")],
                  returns=[{**ret, "txn_id": "r0", "ts": "2001-01-01T00:00:00+00:00"}])
    sink = make(app)
    assert run_once(conn, sink, do_pull=True)
    sink.pull()
    assert [r["due_at"] for r in conn.execute("SELECT due_at FROM loan_extensions")] == ["new"]
    assert conn.execute("SELECT state FROM tool_state WHERE asset_id = 'HHA-0001'").fetchone()[0] == "out"  # r0 is older than the loan
    app.answer["returns"] = [ret]
    sink.pull()
    assert conn.execute("SELECT state FROM tool_state WHERE asset_id = 'HHA-0001'").fetchone()[0] == "available"


def test_a_pin_given_on_the_website_works_at_the_kiosk(conn, make):
    """The website makes the same mark with the key this kiosk shares (lab_give_pin in the database)."""
    import hashlib
    import hmac

    from lab_toolbox import pins

    person = {"person_id": "S-7", "id_code": None, "name": "Lee", "role": "student", "pin_hash": None, "active": True, "email": None, "has_pin": False}
    app = FakeApp(people=[person])
    make(app).pull()
    person["pin_hash"] = "h1$" + hmac.new(app.pin_key, b"0042", hashlib.sha256).hexdigest()
    make(app).pull()
    assert pins.find(conn, "0042")["person_id"] == "S-7"
