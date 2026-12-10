// 固定 v62 私有 SDK 录音 ABI 的显式模型。CPU、ADC16格FIFO、
// 中断入栈和目标固件的save-all ISR继续执行；这里只有ROM服务被替代。
// IMA算术对应当前VM的N-only分支语义，不代表芯片实测编码/时序。
import { createRecordingImaEncoder, recordingWavHeader } from './recording-ima.mjs';

export function createHleRecording({ core, read, write, files, hardwareInterrupts, result, privateFile }) {
  if (!Number.isInteger(privateFile) || privateFile < 19 || privateFile + 275 > 0x4000) {
    throw Error('recording HLE requires a private FS_FILE in physical WRAM');
  }
  const ptr = privateFile;
  let session = null, sequence = 0, timeline = null;
  const now = () => core.s9_get(2) >>> 0;
  function requireActive() {
    if (!session || read(0x7f8) !== 2) throw Error('REC HLE requires an active private recording session');
    return session;
  }
  function start(a) {
    if (hardwareInterrupts !== 'adc') throw Error('REC HLE requires the explicit ADC hardware interrupt policy');
    if (a.length !== 4 || a[0] !== 300 || a[1] !== 1 || a[2] !== 22050 || a[3] !== ptr)
      throw Error('REC HLE supports only the observed [300,1,22050,private FS_FILE] profile');
    if (read(0x7f8) !== 0 || read(ptr + 16) !== 1 || read(ptr + 18) !== 11 || read(ptr + 5) || read(ptr + 13))
      throw Error('REC HLE requires a newly prepared empty private write-mode file');
    if (core.s9_read(2, 0xc) !== 0x2180) throw Error('REC HLE initialization timing covers clockControl=2180 only');
    session = { id: ++sequence, batches: 0, readSamples: 0, warmupSamples: 0, encodedSamples: 0,
      queue: [], queuePeak: 0, encoder: createRecordingImaEncoder(), pending: [...recordingWavHeader(0)],
      blocks: 0, failed: false, active: true };
    timeline = { began: now(), phase: 0 };
    write(0x7f7, 1); write(0x7f9, ptr);
  }
  function startWord() {
    // These IO offsets and total instruction duration were observed on the
    // fixed original ROM/default divider. Self-jumps advance the same ADC
    // model and allow the real guest ISR bridge to interrupt this service.
    const offsets = [7695, 7703, 7706, 7724, 7727, 7730];
    const values = [0x209, 0x201, 0x201, 0x251, 0x8251, 0x8100];
    const elapsed = now() - timeline.began;
    while (timeline.phase < offsets.length && elapsed >= offsets[timeline.phase]) {
      const i = timeline.phase++;
      core.s9_write(2, i === 5 ? 0x20 : 0x26, values[i]);
    }
    if (elapsed < 158106) return 0x8fff;
    timeline = null; write(0x7f8, 2); result(0); return 0xff42;
  }
  function adcIsr() {
    const s = session;
    if (!s?.active) throw Error('REC ADC ISR outside the selected HLE recording session');
    s.batches++;
    core.s9_write(2, 0x23, 0x100);
    for (let i = 0; i < 8; i++) {
      const sample = core.s9_read(2, 0x28);
      s.readSamples++;
      if (s.batches <= 300) { s.warmupSamples++; continue; }
      if (s.queue.length >= 968) throw Error('REC HLE input ring exceeded the observed968-word capacity');
      s.queue.push((sample << 16) >> 16);
    }
    s.queuePeak = Math.max(s.queuePeak, s.queue.length);
    // RETI applies the original ISR return convention. The target save-all
    // bridge restores interrupted registers/flags/masks before its own RETI.
    return 0xff41;
  }
  function encoder() {
    const s = requireActive();
    if (s.failed || s.queue.length < 121) return;
    const block = s.encoder.block(Int16Array.from(s.queue.splice(0, 121)));
    s.pending.push(...block); s.blocks++; s.encodedSamples += 121;
    // The original drain buffer is finite too. This private SDK invokes drain
    // after every encoder call; other invocation patterns are not inferred.
    if (s.pending.length > 1024) throw Error('REC HLE requires the current SDK encoder/drain pairing');
  }
  function drain() {
    const s = requireActive();
    while (!s.failed && s.pending.length >= 512) {
      if (!files.appendFragment(ptr, Uint8Array.from(s.pending.slice(0, 512)))) {
        // HLE的存储错误合同，不复刻原ROM疑似长度下溢。客体SDK仍执行
        // closedResult，读取原始file.error、恢复时钟并捕获本次失败身份。
        failStorage(s, 'drain');
        return;
      }
      s.pending.splice(0, 512);
    }
  }
  function quiesce(s) {
    core.s9_write(2, 0x26, 0x251); core.s9_write(2, 0x20, 0);
    s.discardedOnStop = (s.discardedOnStop ?? 0) + s.queue.length;
    s.queue.length = 0;
  }
  function release(s) {
    s.active = false;
    write(0x7f7, 0); write(0x7f8, 0); write(0x7f9, 0);
    result(0);
  }
  function failStorage(s, phase) {
    s.failed = true;
    s.failure = { phase, fileError: read(ptr + 15), step: now() };
    quiesce(s);
    // 只发布真实成功写入的长度/簇链，绝不改写RIFF头伪造有效录音。
    // 目录关闭本身也可失败；此时保留open/error，禁止授权截断错误对象。
    // 不是事务回滚：已分配簇、短写字节和部分FAT镜像原样保留。
    s.closeAttempted = true;
    s.closeSucceeded = files.close([ptr]) === 1;
    s.failure.closeError = s.closeSucceeded ? 0 : read(ptr + 15);
    if (s.closeSucceeded) write(ptr + 15, s.failure.fileError);
    release(s);
  }
  function stop() {
    const s = requireActive();
    // Original-ROM unserviced3000-PCM probe: Stop drains already encoded bytes
    // but does not invoke the encoder, even with600 usable queued samples.
    // Preserve that cancellation behavior rather than inventing extra frames.
    quiesce(s);
    drain();
    if (s.failed) return;
    if (!s.failed) {
      const header = recordingWavHeader(s.blocks), size = read(ptr + 13) + read(ptr + 14) * 65536;
      if (size === 0) {
        const sector = new Uint8Array(512); sector.set(s.pending); sector.set(header);
        if (!files.appendFragment(ptr, sector)) s.failed = true;
      } else {
        if (s.pending.length && !files.appendFragment(ptr, Uint8Array.from(s.pending))) s.failed = true;
        if (!s.failed && !files.rewritePrefix(ptr, header)) s.failed = true;
      }
    }
    if (s.failed) { failStorage(s, 'stop-data/header'); return; }
    s.closeAttempted = true;
    s.closeSucceeded = files.close([ptr]) === 1;
    if (!s.closeSucceeded) {
      // 关闭失败不重试，不发布成功；也不再次执行目录写入。
      s.failed = true;
      s.failure = { phase: 'close', fileError: read(ptr + 15), step: now(), closeError: read(ptr + 15) };
    }
    release(s);
  }
  return { start, startWord, adcIsr, encoder, drain, stop,
    initializing: () => timeline !== null,
    reset() { session = null; timeline = null; },
    snapshot: () => ({ scope: 'fixed private REC profile; actual ADC FIFO/guest ISR bridge; recovered current-VM IMA encoder; no silicon PCM/timing claim',
      initialization: timeline ? { ...timeline } : null,
      session: session ? Object.fromEntries(Object.entries(session).filter(([k]) => !['queue','pending','encoder'].includes(k))) : null,
      queuedSamples: session?.queue.length ?? 0, pendingBytes: session?.pending.length ?? 0,
      serviceReturnScope: 'start/stop R0 only; storage failure disables ADC/IRQ, clears REC state, preserves file.error and attempts one truthful partial close; guest closedResult returns FFFB; not original corrupt-ROM finalization',
      completeMemoryFootprint: null, staticStackWords: null, physicalValidated: false }) };
}
