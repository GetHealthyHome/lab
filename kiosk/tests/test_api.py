from fastapi.testclient import TestClient

from lab_toolbox import pins
from lab_toolbox.app import create_app
from lab_toolbox.sessions import Kiosk


def pin_login(c, conn, action="out"):
    conn.execute("UPDATE people SET pin_hash = ? WHERE person_id = 'P-1'", (pins.hash_pin("1234"),))
    c.post("/api/mode", json={"action": action})
    return c.post("/api/pin", json={"pin": "1234"})


def test_checkout_over_http(conn, clock):
    with TestClient(create_app(Kiosk(conn, "gate-1", clock=clock))) as c:
        assert c.get("/").status_code == 200
        assert pin_login(c, conn).json()["person"] == "Jordan"
        assert c.post("/api/session/scan", json={"code": "T-0001"}).json()["asset_id"] == "HHA-0001"
        r = c.post("/api/session/scan", json={"code": "NOPE"})
        assert r.status_code == 409 and "Unknown code" in r.json()["reason"]
        st = c.get("/api/session").json()
        assert st["seconds_left"] == 45 and len(st["session"]["items"]) == 1
        assert len(c.post("/api/session/finish").json()["items"]) == 1
        assert c.get("/api/health").json()["sync_pending"] == 1
        assert c.get("/api/session").json()["theme"] == "dark"
        conn.execute("INSERT INTO settings VALUES ('screen_theme', 'light')")  # as pulled from the dashboard
        assert c.get("/api/session").json()["theme"] == "light"


def test_screen_gets_battery_and_kit_piece_names(conn, clock):
    from lab_toolbox.seed import SCREEN_DEMO
    conn.executescript(SCREEN_DEMO)
    with TestClient(create_app(Kiosk(conn, "gate-1", clock=clock))) as c:
        assert c.get("/static/lab-mark.png").status_code == 200
        assert c.get("/static/fonts/material-symbols.woff2").status_code == 200
        assert c.get("/static/fonts/hanken-grotesk.woff2").status_code == 200  # fonts ship with the kiosk, no internet needed
        pin_login(c, conn)
        c.post("/api/session/scan", json={"code": "T-0003"})
        s = c.get("/api/session").json()["session"]
        assert s["battery_options"]["HHA-0003"]["available"][0]["spot"] == "Shelf 02, bay 01, charger 01"
        c.post("/api/session/scan", json={"code": "T-0004"})
        c.post("/api/session/scan", json={"code": "K-0001"})
        c.post("/api/session/finish")
        pin_login(c, conn, "in")
        c.post("/api/session/scan", json={"code": "K-0001"})
        kit = c.get("/api/session").json()["session"]["kits"][0]
        assert [p["name"] for p in kit["waiting"]] == ["Flare tool", "Tubing cutter"]


def test_starts_without_gate_camera_or_buzzer(conn, clock, monkeypatch):
    # no picamera2/gpiozero here, like a Pi whose camera ribbon or buzzer isn't connected yet
    monkeypatch.setenv("GATE_CAMERA", "pi")
    monkeypatch.setenv("BUZZER_PIN", "18")
    with TestClient(create_app(Kiosk(conn, "gate-1", clock=clock))) as c:
        assert c.get("/api/health").status_code == 200


def test_screen_dims_after_closing_until_someone_touches_it(conn, clock, tmp_path):
    from datetime import datetime

    from lab_toolbox import loans
    from lab_toolbox.app import DIM_AFTER_SECONDS, OFF_AFTER_SECONDS, dim_tick
    from lab_toolbox.hardware import Backlight

    night, day = datetime(2026, 1, 5, 23, 0).astimezone(), datetime(2026, 1, 5, 12, 0).astimezone()
    assert loans.closed(conn, night) and not loans.closed(conn, day)
    assert loans.closed(conn, datetime(2026, 1, 5, 6, 59).astimezone())
    assert not loans.closed(conn, datetime(2026, 1, 5, 7, 0).astimezone())
    conn.execute("INSERT INTO settings VALUES ('lab_open', '08:00'), ('lab_close', '01:00')")  # open past midnight
    assert not loans.closed(conn, datetime(2026, 1, 5, 0, 30).astimezone())
    assert loans.closed(conn, datetime(2026, 1, 5, 3, 0).astimezone())
    conn.execute("UPDATE settings SET value = 'late' WHERE key = 'lab_close'")  # mistyped: back to 21:00
    assert loans.closed(conn, night) and not loans.closed(conn, day)

    panel = tmp_path / "10-0045"
    panel.mkdir()
    (panel / "max_brightness").write_text("255")
    (panel / "brightness").write_text("25")  # left dim by a restart in the night
    level = lambda: (panel / "brightness").read_text()
    app = create_app(Kiosk(conn, "gate-1", clock=clock), backlight=Backlight(str(tmp_path)))
    with TestClient(app) as c:
        t0 = app.state.last_touch
        dim_tick(app, night, t0 + DIM_AFTER_SECONDS - 1)
        assert level() == "255"  # someone was here a moment ago (and the first tick always sets the level)
        dim_tick(app, day, t0 + DIM_AFTER_SECONDS)
        assert level() == "255"  # not this soon during opening hours
        dim_tick(app, night, t0 + DIM_AFTER_SECONDS)
        assert level() == "25"
        c.post("/api/wake")  # a touch
        dim_tick(app, night, app.state.last_touch + 1)
        assert level() == "255"
        dim_tick(app, day, app.state.last_touch + OFF_AFTER_SECONDS - 1)
        assert level() == "255"
        dim_tick(app, day, app.state.last_touch + OFF_AFTER_SECONDS)
        assert level() == "0"  # 30 unused minutes: dark at any hour
        assert c.get("/api/session").json()["asleep"] is False
        app.state.last_touch -= OFF_AFTER_SECONDS
        assert c.get("/api/session").json()["asleep"] is True
        c.post("/api/wake")
        assert c.get("/api/session").json()["asleep"] is False and level() != "0"  # lit by the tap itself
        pin_login(c, conn)
        dim_tick(app, night, app.state.last_touch + DIM_AFTER_SECONDS)
        assert level() == "255"  # a session in progress keeps it bright
        dim_tick(app, day, app.state.last_touch + OFF_AFTER_SECONDS)
        assert level() == "255"
    Backlight(str(tmp_path / "none")).set(10)  # a screen with no backlight file: nothing to do, no error


def test_amp_board_plays_every_sound(conn, clock, monkeypatch):
    import io
    import wave

    from lab_toolbox import hardware

    monkeypatch.setenv("BUZZER_PIN", "i2s")
    played = []
    monkeypatch.setattr(hardware.subprocess, "run", lambda cmd, **kw: played.append(kw["input"]))
    with TestClient(create_app(Kiosk(conn, "gate-1", clock=clock))) as c:
        speaker = c.app.state.buzzer
    for name, notes in hardware.SOUNDS.items():
        speaker._play(speaker.wavs[name])
        with wave.open(io.BytesIO(played[-1])) as w:
            assert w.getnchannels() == 2
            assert abs(w.getnframes() / w.getframerate() - sum(s for _, s in notes) - 0.1) < 0.01
            assert any(w.readframes(w.getnframes()))

    def no_amp(*a, **kw):
        raise FileNotFoundError("aplay")

    monkeypatch.setattr(hardware.subprocess, "run", no_amp)
    speaker._play(b"")  # no sound card: logged, never raised
