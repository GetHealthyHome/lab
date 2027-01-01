"""NFC reader for tool stickers: an RC522 (MFRC522) module on the Pi's I2C pins.

Only the sticker's built-in serial number (UID) is read, like reading the number stamped on a key instead of
writing anything onto it, so any NFC sticker works and nothing has to be programmed. An instructor links a
sticker to a tool once at the kiosk (Instructor > tool > Link NFC sticker).
"""
import time

ADDRESS = 0x28
COMMAND, IRQ, ERROR, FIFO, FIFO_LEVEL, BIT_FRAMING = 0x01, 0x04, 0x06, 0x09, 0x0A, 0x0D
SETUP = [
    (0x2A, 0x80), (0x2B, 0xA9), (0x2C, 0x03), (0x2D, 0xE8),  # give up on a silent sticker after 25 ms
    (0x15, 0x40), (0x11, 0x3D),  # the modulation ISO 14443A stickers expect
    (0x26, 0x70),  # highest receiver gain: small stickers, read through the case
    (0x14, 0x83),  # antenna on
]


def crc_a(data) -> list[int]:
    crc = 0x6363
    for byte in data:
        crc ^= byte
        for _ in range(8):
            crc = (crc >> 1) ^ 0x8408 if crc & 1 else crc >> 1
    return [crc & 0xFF, crc >> 8]


class Rc522Reader:
    """Wiring: V to pin 1 (3.3 V), G to a ground pin, SDA to pin 3, SCL to pin 5.
    Needs I2C turned on (install.sh does it) and the kiosk user in the i2c group."""

    def __init__(self, i2c=None):
        if i2c is None:
            import board
            import busio

            i2c = busio.I2C(board.SCL, board.SDA)
        self.i2c = i2c
        while not i2c.try_lock():  # held for good: nothing else uses these pins
            time.sleep(0.01)
        self._get(COMMAND)  # raises OSError if nothing answers

    def _set(self, register: int, *values: int):
        self.i2c.writeto(ADDRESS, bytes([register, *values]))

    def _get(self, register: int, count: int = 1) -> list[int]:
        buf = bytearray(count)
        self.i2c.writeto_then_readfrom(ADDRESS, bytes([register]), buf)
        return list(buf)

    def _ask(self, data: list[int], last_bits: int = 0) -> list[int]:
        """Sends data to the sticker; returns its answer, or [] for none or a garbled one (two stickers at once)."""
        self._set(COMMAND, 0x00)
        self._set(IRQ, 0x7F)
        self._set(FIFO_LEVEL, 0x80)
        self._set(FIFO, *data)
        self._set(COMMAND, 0x0C)
        self._set(BIT_FRAMING, 0x80 | last_bits)
        deadline = time.monotonic() + 0.1
        while not (irq := self._get(IRQ)[0]) & 0x31:
            if time.monotonic() > deadline:
                return []
        if not irq & 0x30 or self._get(ERROR)[0] & 0x1B:
            return []
        count = self._get(FIFO_LEVEL)[0] & 0x7F
        return self._get(FIFO, count) if count else []

    def _uid(self) -> bytes | None:
        # A full restart each time wakes a sticker that already answered, and recovers the reader after a power dip
        self._set(COMMAND, 0x0F)
        time.sleep(0.05)
        for register, value in SETUP:
            self._set(register, value)
        time.sleep(0.005)  # the sticker needs 5 ms of field to wake
        if len(self._ask([0x26], last_bits=7)) != 2:
            return None
        uid = []
        for level in (0x93, 0x95, 0x97):  # 4 UID bytes at the first level; longer UIDs continue on the next
            part = self._ask([level, 0x20])
            if len(part) != 5 or part[0] ^ part[1] ^ part[2] ^ part[3] ^ part[4]:
                return None
            frame = [level, 0x70, *part]
            sak = self._ask(frame + crc_a(frame))
            if len(sak) != 3 or crc_a(sak[:1]) != sak[1:]:
                return None
            if not sak[0] & 0x04:
                return bytes(uid + part[:4])
            uid += part[1:4]
        return None

    def read(self, timeout: float = 0.5) -> str | None:
        """Waits up to `timeout` seconds for a sticker; returns its UID as hex (04A1B2C3D4E5F6) or None."""
        deadline = time.monotonic() + timeout
        while True:
            if uid := self._uid():
                return uid.hex().upper()
            if time.monotonic() > deadline:
                return None
