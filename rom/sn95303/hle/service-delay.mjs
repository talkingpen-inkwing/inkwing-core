// Fixed-ROM delay differentials expressed as VM instruction counts. This is
// not wall-clock, watchdog, IRQ, or silicon timing emulation.
export function createRomDelayModel(core) {
  let delay = null;

  function begin(argument, factor) {
    if (argument < 1 || argument > 1000 || (core.s9_read(2, 0x0c) & 0x6000) !== 0) {
      throw Error('delay HLE covers arguments 1..1000 at the default VM clock divider only');
    }
    delay = {
      entry: core.s9_get(0) >>> 0,
      remaining: factor * argument + 22
    };
    return word();
  }

  function word() {
    if (!delay) throw Error('delay HLE has no active service');
    if (--delay.remaining === 0) {
      delay = null;
      return 0xff42;
    }
    return 0x8fff;
  }

  return {
    begin,
    word,
    active: () => delay !== null,
    snapshot: () => ({ ...delay })
  };
}
