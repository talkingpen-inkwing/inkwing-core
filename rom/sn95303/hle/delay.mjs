// The fixed ROM's two delays have the same frame and clobbers. They differ
// only in the counted watchdog loop. No wall-clock or IRQ source is implied.
const innerCounts = new Map([
  [0x28b6bc, 6000],
  [0x28b740, 6]
]);

export function applyStockDelay(core, { entry, caller, watchdog }) {
  const inner = innerCounts.get(entry);
  if (!inner || !watchdog) return null;
  const sp = core.s9_read(2, 0x18),
    resume = caller + 2;
  if (sp < 3 || sp + 5 > 0x4000 || core.s9_read(2, 0x0d) & 0xfe || core.s9_read(1, sp - 2) !== (resume & 0xffff) || core.s9_read(1, sp - 1) !== resume >>> 16)
    return null;
  const count = core.s9_read(1, sp - 3);
  if (!count) return null; // The ROM's zero-count wraparound branch is outside this model.
  const reads = [core.s9_read(1, 0), core.s9_read(2, 0), sp + 1, core.s9_get(20), core.s9_read(2, 2)];
  reads.forEach((word, i) => core.s9_write(1, sp + i, word));
  const fed = watchdog.read() | 0x4000;
  watchdog.write(fed, inner * count);
  core.s9_set(16, reads[0]);
  core.s9_set(18, fed);
  return {
    name: entry === 0x28b740 ? 'stock-peer-delay' : 'stock-watchdog-delay',
    entryWord: entry,
    callerPcWord: caller,
    returnPcWord: resume,
    count,
    watchdogRefreshes: inner * count,
    timing: 'collapsed; no wall-clock wait',
    ramWrites: reads.length,
    cpuRegisterWrites: 2,
    opcode: 0xff42
  };
}
