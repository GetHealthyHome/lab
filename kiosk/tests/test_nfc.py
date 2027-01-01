import pytest

from lab_toolbox.nfc import Rc522Reader, crc_a


class FakeI2c:
    """An RC522 with one sticker on it, at the register level."""

    def __init__(self, uid=None, error=0):
        self.uid, self.error = bytes.fromhex(uid) if uid else None, error
        self.regs, self.fifo = {}, []

    def try_lock(self):
        return True

    def writeto(self, address, data):
        assert address == 0x28
        reg, values = data[0], list(data[1:])
        if reg == 0x09:
            self.fifo += values
        elif reg == 0x0A:
            self.fifo = []
        else:
            self.regs[reg] = values[0]
            if reg == 0x0D and values[0] & 0x80:
                self.fifo = self.answer(self.fifo, values[0] & 7)
                self.regs[0x04] = 0x30 if self.fifo else 0x01

    def writeto_then_readfrom(self, address, out, buf):
        assert address == 0x28
        reg = out[0]
        if reg == 0x09:
            buf[:] = self.fifo[:len(buf)]
        else:
            buf[0] = {0x0A: len(self.fifo), 0x06: self.error}.get(reg, self.regs.get(reg, 0))

    def answer(self, sent, bits):
        if self.uid is None or self.regs.get(0x14, 0) & 3 != 3:
            return []
        if sent == [0x26] and bits == 7:
            return [0x44, 0x00]
        level = (0x93, 0x95).index(sent[0])
        long = len(self.uid) == 7
        part = [0x88, *self.uid[:3]] if long and level == 0 else list(self.uid[-4:])
        part.append(part[0] ^ part[1] ^ part[2] ^ part[3])
        if sent[1] == 0x20:
            return part
        frame = [sent[0], 0x70, *part]
        assert sent == frame + crc_a(frame)
        sak = [0x04 if long and level == 0 else 0x00]
        return sak + crc_a(sak)


def test_crc_a_known_value():
    assert crc_a([0x50, 0x00]) == [0x57, 0xCD]  # the HALT frame printed in every ISO 14443A guide


@pytest.mark.parametrize("uid", ["04A1B2C3D4E5F6", "DEADBEEF"])
def test_reads_uid_every_time(uid):
    reader = Rc522Reader(FakeI2c(uid))
    assert [reader.read(0), reader.read(0)] == [uid, uid]


def test_nothing_there_or_two_stickers_at_once():
    assert Rc522Reader(FakeI2c()).read(0) is None
    assert Rc522Reader(FakeI2c("04A1B2C3D4E5F6", error=0x08)).read(0) is None
