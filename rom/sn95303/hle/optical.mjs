// Common two-wire optical receiver ABI at the decoded-frame boundary. The
// original guest still detects the pending pin, parses the words, and routes OID.
const OPTICAL_TX = 0x6a8,
  OPTICAL_RX = 0x6d4,
  FRAME_PENDING = 0x305,
  READ_WRAPPER = 0x31c,
  SETTLE_DELAY = 0x67d;

export function createOriginalOpticalHle(core, gpio, { compatiblePeer = true } = {}) {
  const queue = [],
    events = [];
  let wakeSent = null,
    clockHigh = false,
    awake = false;
  const rd = (a) => core.s9_read(1, a);
  function enqueue(frame, kind = 'stimulus') {
    const { upper, lower } = frame;
    if (![upper, lower].every((value) => Number.isInteger(value) && value >= 0 && value <= 0xffffffff)) throw Error('optical input needs two unsigned dwords');
    if (queue.length >= 16) throw Error('stock optical queue is full');
    queue.push({ upper, lower, kind });
  }
  return {
    enqueue,
    write(space, address, value) {
      if (space !== 2 || address !== 0x69) return;
      const high = !!(value & 0x4000);
      if (compatiblePeer && wakeSent !== null && clockHigh && !high && !queue.length) {
        enqueue({ upper: 0xa0000000, lower: 0xfff8 }, 'peer-wake-reply');
        wakeSent = null;
      }
      clockHigh = high;
    },
    read(space, address, keys) {
      if (space !== 2 || address !== 0x69 || !gpio.initialized()) return;
      const direction = gpio.latch(0x6a);
      if (direction & 0x8000) return;
      const value = keys ?? gpio.latch(0x69);
      return queue.length ? value & 0x7fff : value | 0x8000;
    },
    call(entry, caller) {
      if (!gpio.initialized() || ![OPTICAL_TX, OPTICAL_RX, FRAME_PENDING, READ_WRAPPER, SETTLE_DELAY].includes(entry)) return null;
      const sp = core.s9_read(2, 0x18),
        resume = caller + 2;
      if (sp < 2 || sp > 0x3ff8 || rd(sp - 2) + rd(sp - 1) * 65536 !== resume) return null;
      const step = core.s9_get(2) >>> 0;
      if (entry === SETTLE_DELAY) {
        core.s9_set(18, 0);
        core.s9_write(2, 0, (core.s9_read(2, 0) & ~0xf) | 5);
        return { name: 'stock-optical-settle-delay', opcode: 0xff42, cpuRegisterWrites: 1, ramWrites: 0 };
      }
      if (entry === FRAME_PENDING) {
        const level = queue.length ? 0 : 0x8000;
        core.s9_set(16, rd(0xc));
        core.s9_set(17, level);
        core.s9_set(18, Number(!!level));
        core.s9_write(1, sp, rd(0xc));
        core.s9_write(2, 0, (core.s9_read(2, 0) & ~0xf) | (level ? 2 : 1));
        return { name: 'stock-optical-frame-ready', opcode: 0xff42, cpuRegisterWrites: 3, ramWrites: 1 };
      }
      if (entry === OPTICAL_TX) {
        const byte = rd(0x23f) & 255;
        events.push({ kind: 'send8', step, caller, byte });
        // The verified compatible peer replies to the ordinary wake command.
        // Its reply and application input are kept separate in the evidence.
        if (compatiblePeer && byte === 0x56) {
          wakeSent = step;
          clockHigh = false;
        }
        gpio.writePeripheralRegister(0x6a, gpio.latch(0x6a) & 0x7fff);
        gpio.writeOutputLatch(0x69, gpio.latch(0x69) & 0xbfff);
        core.s9_write(1, 0x23f, (rd(0x23f) << 8) & 0xffff);
        core.s9_set(18, 0);
        core.s9_set(19, 0);
        return { name: 'stock-optical-send8', opcode: 0xff42, cpuRegisterWrites: 2, ramWrites: 1 };
      }
      const frame = queue.shift();
      if (!frame) return null;
      if (frame.kind === 'peer-wake-reply') awake = true;
      const words = [frame.lower & 65535, frame.lower >>> 16, frame.upper & 65535, frame.upper >>> 16];
      words.forEach((w, i) => core.s9_write(1, 0x23b + i, w));
      gpio.writePeripheralRegister(0x6a, gpio.latch(0x6a) & 0x7fff);
      gpio.writeOutputLatch(0x69, gpio.latch(0x69) & 0x3fff);
      core.s9_set(18, 0);
      core.s9_set(19, 0);
      events.push({ ...frame, kind: 'read64', source: frame.kind, step, caller, words });
      return { name: 'stock-optical-read64', opcode: 0xff42, cpuRegisterWrites: 2, ramWrites: 4 };
    },
    command(byte, caller, resultOut, statusOut) {
      if (!awake || ![0x56, 0x73, 0xa3, 0xac, 0xa6, 0x24].includes(byte)) return null;
      // Original V013 may repeat wake after idle on the same wire. Route
      // that reply through its original poll/parser instead of returning OID.
      if (byte === 0x56 && caller === 0x41e95a && compatiblePeer) {
        if (!queue.length) enqueue({ upper: 0xa0000000, lower: 0xfff8 }, 'peer-wake-reply');
        events.push({ kind: 'repeat-wake', step: core.s9_get(2) >>> 0, caller, byte });
        core.s9_set(18, 1);
        return { name: 'stock-optical-wake-request', opcode: 0xff42, cpuRegisterWrites: 1, ramWrites: 0 };
      }
      if (byte === 0x56) return null;
      // The fixed native fixture supplies a wake frame only. Later commands
      // complete through the actual unresponsive-peer timeout (R0=1).
      const step = core.s9_get(2) >>> 0;
      events.push({ kind: 'configuration-command', step, caller, byte, reply: null });
      const words = Number(resultOut !== undefined && statusOut !== undefined);
      if (words) {
        core.s9_write(1, resultOut, 0);
        core.s9_write(1, statusOut, 0);
      }
      core.s9_set(18, 1);
      return { name: 'stock-optical-config-timeout', opcode: 0xff42, cpuRegisterWrites: 1, ramWrites: 2 * words };
    },
    snapshot: () => ({ boundary: 'decoded four-word frame; no optical timing claim', queued: queue.length, events: structuredClone(events) })
  };
}
