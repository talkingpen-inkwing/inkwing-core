// Original MP3 ABI with a verified external renderer. Original file blocks
// enter through SD DMA; the core still executes the stock transform callback.
import { enc } from '../../../compiler/encoder.ts';
import { sha256 } from '../../../vm/s9ke/assets.mjs';
import { SD_ROM_ENTRIES } from './sd.mjs';
import { findMpegFrame } from './mpeg.mjs';

const START = 0x287f4f,
  PROCESS = 0x287633,
  STATUS = 0x28beb2,
  STOP = 0x28acc0,
  MONO_CONFIG = 0x282076;
const CALLBACK = 0x4030,
  BUFFER = 0x2e92,
  PLAY = 0x7a1,
  END = 0x79d,
  FILE_HANDLE = 0x79c,
  RING_OFFSET = 0x79f,
  TRANSFORM = 0x79b;
const RETFF = 0xff42;
const MAX_RANGE = 16 * 1024 * 1024;

export function createOriginalAudioHle(core, storage, flash, { verifyBlock, verifyOutput, onVerifiedOutput }) {
  if (typeof verifyOutput !== 'function' || typeof verifyBlock !== 'function') throw Error('stock output requires independent block and output verifiers');
  if (onVerifiedOutput !== undefined && typeof onVerifiedOutput !== 'function') throw Error('invalid external audio observer');
  const rd = (a) => core.s9_read(1, a),
    word = (a) => rd(a) + rd(a + 1) * 65536,
    sp = () => core.s9_read(2, 0x18);
  const put = (a, v) => core.s9_write(1, a, v),
    set32 = (a, v) => {
      put(a, v & 0xffff);
      put(a + 1, v >>> 16);
    };
  const step = () => core.s9_get(2) >>> 0;
  let active = null,
    firstEnd = null,
    fileEnd = null,
    trampoline = null,
    sequence = 0,
    registerWrites = 0,
    ramWrites = 0;
  const history = [];
  const result = (r0) => {
    core.s9_set(18, r0);
    registerWrites++;
    return RETFF;
  };
  const updateRam = (a, v) => {
    put(a, v);
    ramWrites++;
  };
  const fromBuffer = (buffer) => Uint8Array.from({ length: 512 }, (_, i) => (rd(buffer + (i >>> 1)) >>> ((i & 1) * 8)) & 255);
  function sourceEvidence(s) {
    return { id: s.id, file: s.file, begin: s.begin, end: s.end, size: s.size, cluster: s.cluster, transformed: s.transformed };
  }
  function record(kind, s, extra = {}) {
    history.push({ kind, step: step(), ...sourceEvidence(s), ...extra });
  }
  function reject(reason) {
    record('rejected', active, { reason });
    active = trampoline = null;
    updateRam(PLAY, 0);
    return result(1);
  }
  function accept(s) {
    const begin = s.file ? s.begin & ~1 : s.begin - 0x400000;
    set32(0x791, s.file ? s.end : s.end - 0x400000);
    set32(0x793, begin);
    ramWrites += 4;
    updateRam(END, 0);
    updateRam(PLAY, 1);
    s.started = true;
    record('start-accepted', s);
  }
  function finish(s) {
    const evidence = { ...sourceEvidence(s), blocks: s.blocks.length, sha256: sha256(s.output) };
    const verified = verifyOutput({ ...evidence, bytes: s.output.slice() });
    if (!verified || verified.sha256 !== evidence.sha256) return false;
    s.verified = true;
    record('output-verified', s, { output: verified, blockAudit: s.blocks });
    if (onVerifiedOutput) {
      s.pendingExternal = { id: s.id, sha256: evidence.sha256 };
      onVerifiedOutput({ ...evidence, bytes: s.output.slice() });
    }
    return true;
  }
  function completeExternalAudio(id, sha256) {
    const pending = active?.pendingExternal;
    if (!pending || id !== pending.id || sha256 !== pending.sha256) return false;
    active.pendingExternal = null;
    return true;
  }
  function prepareFile(s) {
    const { file, size, begin } = s;
    const aligned = begin & ~511;
    if (word(file + 11) === aligned) return true;
    if (aligned >= size) return false;
    return storage.call(SD_ROM_ENTRIES.seek, [0, aligned & 0xffff, aligned >>> 16, file]) === 1;
  }
  function readBlock(s) {
    if (storage.call(SD_ROM_ENTRIES.read512, [s.file, BUFFER]) !== 1) return null;
    const dma = storage.lastFileRead();
    if (!dma || dma.handle !== s.file || dma.buffer !== BUFFER || dma.position !== s.position) return null;
    return { dma, raw: fromBuffer(BUFFER) };
  }
  function collect(s, { dma, raw }, decoded) {
    const lowByte = Math.max(s.begin, dma.position),
      highByte = Math.min(s.end, dma.position + dma.bytes);
    if (highByte <= lowByte) return false;
    const rawSha256 = sha256(raw),
      decodedSha256 = sha256(decoded);
    const verified = verifyBlock({ ...sourceEvidence(s), ...dma, raw: raw.slice(), decoded: decoded.slice(), rawSha256, decodedSha256 });
    if (!verified || verified.rawSha256 !== rawSha256 || verified.decodedSha256 !== decodedSha256) return false;
    s.output.set(decoded.subarray(lowByte - dma.position, highByte - dma.position), lowByte - s.begin);
    s.position += 512;
    s.blocks.push({ ...dma, rawSha256, decodedSha256, oracle: verified, callback: s.transformed ? CALLBACK : null });
    return true;
  }
  function nextBlock(entry, s) {
    const stack = sp(),
      frame = rd(0);
    if (
      stack < 2 ||
      stack + 3 >= 0x4000 ||
      (frame >= BUFFER && frame < BUFFER + 256) ||
      (s.file < BUFFER + 256 && BUFFER < s.file + 19) ||
      (stack >= BUFFER && stack < BUFFER + 256)
    )
      return reject('unsafe callback stack or buffer aliases an active file');
    const block = readBlock(s);
    if (!block) return reject('file-sector DMA failed');
    if (!s.transformed) return collect(s, block, block.raw) ? afterBlock(s) : reject('untransformed block disagrees with the oracle');
    // Stock Start writes 079c before its first codec read. Some original
    // callbacks ignore the buffer argument and use 079c / 079f to find the
    // current file cursor and ring-buffer slot. This model uses slot zero.
    if (rd(RING_OFFSET) !== 0) updateRam(RING_OFFSET, 0);
    // Execute the real CALLFF including its two stack pushes. The callback
    // may itself call other modeled ROM services. A jump into this window by
    // some other caller is not a valid callback return.
    const words = [...enc.imm(0, BUFFER), enc.push(0), ...enc.far('call', CALLBACK), enc.pop(0), RETFF];
    trampoline = { entry, words, s, block, stack, outer: word(stack - 2), frame, returned: false };
    return words[0];
  }
  function afterBlock(s) {
    const finished = s.position >= s.end;
    if (!s.started) {
      // Require a real MPEG header in the blocks seen so far.
      if (!findMpegFrame(s.output.subarray(0, Math.min(s.end, s.position) - s.begin))) {
        if (finished) return reject('stock stream has no MPEG frame');
        return null;
      }
      accept(s);
    }
    if (finished && !finish(s)) return reject('full output disagrees with the external oracle');
    return result(0);
  }
  function fetchSynthetic(address) {
    if (!trampoline) return undefined;
    const t = trampoline,
      index = address - t.entry,
      last = t.words.length - 1;
    if (index <= 0 || index > last) return undefined;
    // CALLFF fetches its low word with PC already pointing at it.
    // Every executable offset still belongs to this live activation.
    if (index === last - 1) {
      if (sp() !== t.stack + 1 || rd(t.stack) !== BUFFER || word(t.stack - 2) !== t.outer || rd(0) !== t.frame)
        throw Error('stock audio callback did not return to its own balanced frame');
      t.returned = true;
    }
    if (index === last) {
      if (!t.returned || sp() !== t.stack) throw Error('stock audio callback did not release its argument');
      trampoline = null;
      if (!collect(t.s, t.block, fromBuffer(BUFFER))) return reject('stock callback bytes disagree with the oracle');
      const op = afterBlock(t.s);
      if (op === null) {
        // Retry a header scan only after another complete SD block and actual
        // callback. This synthetic short jump only targets the same service.
        t.s.needHeader = true;
        return 0x8000 | (-(index + 1) & 0xfff);
      }
      return op;
    }
    return t.words[index];
  }
  function call(entry, args) {
    if (entry === MONO_CONFIG) {
      const top = sp(),
        frame = rd(0),
        argument = args[0],
        page = rd(0x240) & 0xfe;
      if (argument > 1 || top + 2 >= 0x4000 || (page << 8) + 0xd2 >= 0x4000 || core.s9_read(2, 5)) return undefined;
      updateRam(top, frame);
      updateRam(top + 1, core.s9_read(2, 0xd));
      updateRam((page << 8) + 0xd2, argument);
      core.s9_set(16, frame);
      core.s9_set(18, top + 2);
      core.s9_set(19, top - 3);
      core.s9_write(2, 2, top - 2);
      core.s9_write(2, 3, 0x240);
      core.s9_write(2, 0, (core.s9_read(2, 0) & ~0x2f) | 4);
      registerWrites += 3;
      return RETFF;
    }
    if (entry === STATUS) {
      core.s9_write(2, 2, PLAY);
      return result(rd(PLAY));
    }
    if (entry === STOP) {
      if (active) {
        record('interrupted', active);
        active = trampoline = null;
        updateRam(PLAY, 0);
        updateRam(END, 1);
      } else if ([1, 3].includes(rd(PLAY))) return undefined;
      core.s9_write(1, sp(), core.s9_get(18));
      core.s9_write(2, 2, PLAY);
      core.s9_set(17, (rd(PLAY) - 3) & 0xffff);
      core.s9_set(20, 3);
      core.s9_write(2, 0, (core.s9_read(2, 0) & ~0xf) | (rd(PLAY) < 3 ? 2 : 4));
      ramWrites++;
      registerWrites += 2;
      return RETFF;
    }
    if (entry === START) {
      if (active?.needHeader) {
        active.needHeader = false;
        return nextBlock(entry, active);
      }
      if (active) return undefined; // Stop/pause and preemption have distinct ABI contracts.
      const [el, eh, bl, bh, file] = args,
        begin = bl + bh * 65536,
        end = el + eh * 65536;
      if (end <= begin) return result(1);
      const transformed = file !== 0 && rd(TRANSFORM) === 1;
      if (file && (file + 19 > 0x4000 || rd(file) !== 0 || rd(file + 16) !== 1 || rd(file + 18) !== 1)) return undefined;
      if (file && rd(TRANSFORM) !== 0 && !transformed) return undefined;
      if (transformed && (begin | end) & 511) return undefined;
      const size = file ? word(file + 13) : flash.length,
        cluster = file ? word(file + 5) : null;
      const startByte = file ? begin : (begin - 0x400000) * 2,
        endByte = file ? end : (end - 0x400000) * 2;
      if (startByte < 0 || endByte > size || endByte - startByte > MAX_RANGE) return result(1);
      const s = (active = {
        id: ++sequence,
        file,
        begin,
        end,
        size,
        cluster,
        transformed,
        blocks: [],
        position: begin & ~511,
        output: new Uint8Array(endByte - startByte)
      });
      if (!file) {
        updateRam(FILE_HANDLE, 0);
        s.output.set(flash.subarray(startByte, endByte));
        if (!findMpegFrame(s.output) || !finish(s)) return reject('SPI asset disagrees with the external oracle');
        accept(s);
        return result(0);
      }
      if (!prepareFile(s)) return reject('original file cursor could not seek to the requested audio');
      updateRam(FILE_HANDLE, s.file);
      if (s.transformed) return nextBlock(entry, s);
      while (!s.started && s.position < s.end) {
        const op = nextBlock(entry, s);
        if (op !== null) return op;
      }
    }
    if (entry === PROCESS) {
      if (!active) return rd(PLAY) === 0 ? result(0) : undefined;
      if (active.pendingExternal) return undefined;
      if (active.verified) {
        // Explicit external completion: return the codec to END only once
        // the complete stream (and all guest block callbacks) was verified.
        updateRam(PLAY, 0);
        updateRam(END, 1);
        record('external-end', active, { entryWord: PROCESS, play: 0, endFlag: 1, source: onVerifiedOutput ? 'browser-external-audio-verification' : 'external-output-oracle' });
        firstEnd ??= step();
        if (active.file) fileEnd = step();
        active = null;
        return result(0);
      }
      if (rd(PLAY) !== 1 || trampoline) return undefined;
      return nextBlock(entry, active);
    }
  }
  return {
    call,
    completeExternalAudio,
    waitsAt: (pcWord) => pcWord === PROCESS && Boolean(active?.pendingExternal),
    fetchSynthetic,
    idle: () => active === null,
    firstEnd: () => firstEnd,
    fileEnd: () => fileEnd,
    isCallbackReturn: (word) => !!trampoline && word === trampoline.entry + trampoline.words.length - 2,
    snapshot: () => ({
      events: structuredClone(history), active: active && sourceEvidence(active),
      pendingExternal: active?.pendingExternal ? { ...active.pendingExternal } : null,
      ramWrites, registerWrites
    })
  };
}

export const stockAudioArgc = new Map([
  [START, 5],
  [PROCESS, 0],
  [STATUS, 0],
  [STOP, 0],
  [MONO_CONFIG, 1]
]);
