import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { createOriginalAudioHle } from '@inkwing/engine/rom/sn95303/hle/audio.mjs';
import { applyStockDelay } from '@inkwing/engine/rom/sn95303/hle/delay.mjs';
import { findMpegFrame } from '@inkwing/engine/rom/sn95303/hle/mpeg.mjs';
import { createOriginalOpticalHle } from '@inkwing/engine/rom/sn95303/hle/optical.mjs';
import { createHleRecording } from '@inkwing/engine/rom/sn95303/hle/recording.mjs';
import { createHleWav } from '@inkwing/engine/rom/sn95303/hle/wav.mjs';
import { createRomDelayModel } from '@inkwing/engine/rom/sn95303/hle/service-delay.mjs';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function fakeCore({ step = 0, stackPointer = 0x100 } = {}) {
  const words = new Uint16Array(0x4000);
  const io = new Uint16Array(0x10000);
  const registers = new Map([[2, step], [20, 0]]);
  io[0x18] = stackPointer;
  return {
    words,
    io,
    registers,
    get step() {
      return registers.get(2);
    },
    set step(value) {
      registers.set(2, value);
    },
    s9_get(register) {
      return registers.get(register) ?? 0;
    },
    s9_set(register, value) {
      registers.set(register, value & 0xffff);
    },
    s9_read(space, address) {
      return space === 2 ? io[address] : words[address];
    },
    s9_write(space, address, value) {
      if (space === 2) io[address] = value & 0xffff;
      else words[address] = value & 0xffff;
    }
  };
}

function mpegBytes(length = 1024) {
  const bytes = new Uint8Array(length);
  bytes.set([0xff, 0xfb, 0x90, 0x64], 0);
  return bytes;
}

test('MPEG header validation accepts complete Layer III frames and rejects incomplete variants', () => {
  const frame = findMpegFrame(mpegBytes());
  assert.deepEqual(frame, {
    byteOffset: 0,
    frameBytes: 417,
    sampleRate: 44100,
    bitrateKbps: 128,
    version: 3
  });
  assert.equal(findMpegFrame(mpegBytes().slice(0, 416)), null);
  const reserved = mpegBytes();
  reserved[1] = 0xf5;
  assert.equal(findMpegFrame(reserved), null);
});

test('original audio HLE verifies SPI and file-backed streams before external END', () => {
  const output = mpegBytes(1024);
  const outputHash = sha256(output);
  const verifiers = { blocks: 0, outputs: 0 };
  const audio = createOriginalAudioHle(fakeCore(), null, output, {
    verifyBlock() {
      throw Error('SPI stream must not claim a block oracle');
    },
    verifyOutput({ bytes, sha256: hash }) {
      verifiers.outputs++;
      assert.deepEqual(bytes, output);
      assert.equal(hash, outputHash);
      return { sha256: hash };
    }
  });

  assert.equal(audio.call(0x287f4f, [0x200, 0x40, 0, 0x40, 0]), 0xff42);
  assert.deepEqual(audio.snapshot().events.map((event) => event.kind), ['output-verified', 'start-accepted']);
  assert.equal(audio.call(0x287633, []), 0xff42);
  assert.equal(audio.idle(), true);
  assert.equal(verifiers.outputs, 1);

  const core = fakeCore();
  const handle = 0x2200;
  core.words[handle + 16] = 1;
  core.words[handle + 18] = 1;
  core.words[handle + 13] = output.length;
  let filePosition = 0;
  const storage = {
    call(entry, [target, buffer]) {
      assert.equal(entry, 0x28aa63);
      assert.equal(target, handle);
      const position = filePosition;
      for (let index = 0; index < 256; index++) {
        const offset = position + index * 2;
        core.words[buffer + index] = output[offset] | (output[offset + 1] << 8);
      }
      filePosition += 512;
      return 1;
    },
    lastFileRead: () => ({ handle, buffer: 0x2e92, position: filePosition - 512, bytes: 512 })
  };
  const fileAudio = createOriginalAudioHle(core, storage, new Uint8Array(), {
    verifyBlock({ raw, position, rawSha256, decodedSha256 }) {
      verifiers.blocks++;
      assert.deepEqual(raw, output.slice(position, position + 512));
      assert.equal(rawSha256, sha256(output.slice(position, position + 512)));
      assert.equal(decodedSha256, rawSha256);
      return { rawSha256, decodedSha256 };
    },
    verifyOutput({ bytes, sha256: hash }) {
      assert.deepEqual(bytes, output);
      return { sha256: hash };
    }
  });
  assert.equal(fileAudio.call(0x287f4f, [output.length, 0, 0, 0, handle]), 0xff42);
  assert.equal(fileAudio.call(0x287633, []), 0xff42);
  assert.equal(fileAudio.call(0x287633, []), 0xff42);
  assert.equal(fileAudio.idle(), true);
  assert.equal(verifiers.blocks, 2);
});

test('WAV HLE validates the fixed IMA header and routes callbacks through guest code', () => {
  const core = fakeCore();
  const pointer = 0x2200;
  const file = new Uint8Array(512);
  const view = new DataView(file.buffer);
  const tag = (offset, text) => file.set(Array.from(text, (character) => character.charCodeAt(0)), offset);
  tag(0, 'RIFF');
  view.setUint32(4, 500, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 20, true);
  view.setUint16(20, 0x11, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 22050, true);
  view.setUint16(32, 64, true);
  view.setUint16(34, 4, true);
  view.setUint16(38, 121, true);
  tag(40, 'fact');
  view.setUint32(48, 4, true);
  tag(52, 'data');
  view.setUint32(56, 448, true);
  core.words[pointer + 13] = file.length;

  const callbacks = [];
  const outputs = [];
  const files = {
    read512: () => 1,
    readAt: (_, offset, length) => file.slice(offset, offset + length),
    rewritePrefix: () => true,
    close: () => 1
  };
  const wav = createHleWav({
    core,
    read: (address) => core.words[address],
    write: (address, value) => {
      core.words[address] = value;
    },
    files,
    result: (value) => outputs.push(value),
    program(words, finish) {
      callbacks.push({ words: [...words], finish });
      return words[0];
    },
    privateFile: pointer,
    initCallback: 0x4026,
    stopCallback: 0x4028
  });

  assert.throws(() => createHleWav({ core, files, privateFile: 0, initCallback: 1, stopCallback: 2 }), /private FS_FILE/);
  assert.equal(wav.start([30, 0, pointer]), callbacks[0].words[0]);
  assert.equal(core.words[0x3b31], 1);
  wav.outputMode([5]);
  wav.outputInit([0, 5]);
  assert.deepEqual(outputs, [0x250, 3]);
  assert.equal(wav.stop(), callbacks[1].words[0]);
  callbacks[1].finish();
  assert.equal(core.words[0x3b31], 0);
  assert.deepEqual(callbacks.map(({ words }) => words.at(-1)), [0xff42, 0xff42]);
});

test('recording HLE consumes ADC samples through IMA blocks and truthful storage', () => {
  const core = fakeCore();
  const pointer = 0x2200;
  core.io[0x0c] = 0x2180;
  core.io[0x28] = 0x1234;
  core.words[pointer + 16] = 1;
  core.words[pointer + 18] = 11;
  const appended = [];
  const results = [];
  const files = {
    appendFragment(_, bytes) {
      appended.push(bytes.slice());
      const size = appended.reduce((total, item) => total + item.length, 0);
      core.words[pointer + 13] = size & 0xffff;
      core.words[pointer + 14] = size >>> 16;
      return true;
    },
    rewritePrefix: () => true,
    close: () => 1
  };
  const recording = createHleRecording({
    core,
    read: (address) => core.words[address],
    write: (address, value) => {
      core.words[address] = value;
    },
    files,
    hardwareInterrupts: 'adc',
    result: (value) => results.push(value),
    privateFile: pointer
  });

  assert.throws(() => createHleRecording({ privateFile: 0 }), /private FS_FILE/);
  recording.start([300, 1, 22050, pointer]);
  assert.equal(recording.initializing(), true);
  core.step = 200000;
  assert.equal(recording.startWord(), 0xff42);
  assert.equal(core.words[0x7f8], 2);
  for (let index = 0; index < 421; index++) assert.equal(recording.adcIsr(), 0xff41);
  for (let index = 0; index < 8; index++) recording.encoder();
  recording.drain();
  recording.stop();
  const snapshot = recording.snapshot();
  assert.equal(snapshot.session.failed, false);
  assert.equal(snapshot.session.readSamples, 421 * 8);
  assert.equal(snapshot.session.encodedSamples, 968);
  assert.equal(snapshot.session.blocks, 8);
  assert.ok(appended.length >= 1);
  assert.deepEqual(results, [0, 0]);
});

test('optical HLE queues decoded frames and fails closed without initialized GPIO', () => {
  const core = fakeCore();
  const caller = 0x1000;
  core.words[0xfe] = 0x1002;
  core.words[0xff] = 0;
  const latches = new Map([
    [0x69, 0xffff],
    [0x6a, 0]
  ]);
  const gpio = {
    initialized: () => gpioReady,
    latch: (address) => latches.get(address) ?? 0,
    writePeripheralRegister: (address, value) => latches.set(address, value),
    writeOutputLatch(address, value) {
      latches.set(address, value);
    }
  };
  let gpioReady = false;
  const optical = createOriginalOpticalHle(core, gpio);
  assert.equal(optical.call(0x6a8, caller), null);

  gpioReady = true;
  core.words[0x23f] = 0x56;
  const send = optical.call(0x6a8, caller);
  assert.deepEqual([send.name, send.opcode], ['stock-optical-send8', 0xff42]);
  assert.equal(latches.get(0x6a) & 0x8000, 0);

  optical.enqueue({ upper: 0xa0000000, lower: 0x00012345 });
  assert.equal(optical.read(2, 0x69, 0xffff), 0x7fff);
  const frame = optical.call(0x6d4, caller);
  assert.equal(frame?.name, 'stock-optical-read64');
  assert.deepEqual(Array.from(core.words.slice(0x23b, 0x23f)), [0x2345, 0x0001, 0x0000, 0xa000]);
  assert.deepEqual(optical.snapshot().events.at(-1).words, [0x2345, 0x0001, 0x0000, 0xa000]);
  assert.equal(optical.read(2, 0x69, 0xffff), 0xffff);
  assert.throws(() => optical.enqueue({ upper: -1, lower: 0 }), /two unsigned dwords/);
  for (let index = 0; index < 16; index++) optical.enqueue({ upper: 0, lower: 0 });
  assert.throws(() => optical.enqueue({ upper: 0, lower: 0 }), /queue is full/);
});

test('stock and service delay models collapse counted loops without timing claims', () => {
  const core = fakeCore();
  core.words[0xfd] = 2;
  core.words[0xfe] = 0x1002;
  core.words[0xff] = 0;
  const watchdogWrites = [];
  const watchdog = {
    read: () => 0x8000,
    write(value, refreshes) {
      watchdogWrites.push({ value, refreshes });
    }
  };
  const result = applyStockDelay(core, { entry: 0x28b6bc, caller: 0x1000, watchdog });
  assert.equal(result.watchdogRefreshes, 12000);
  assert.equal(result.opcode, 0xff42);
  assert.deepEqual(watchdogWrites, [{ value: 0xc000, refreshes: 12000 }]);
  assert.equal(applyStockDelay(core, { entry: 0x1234, caller: 0x1000, watchdog }), null);

  const serviceCore = fakeCore();
  const delay = createRomDelayModel(serviceCore);
  serviceCore.registers.set(0, 0x28b6bc);
  assert.equal(delay.active(), false);
  assert.equal(delay.begin(1, 45), 0x8fff);
  assert.deepEqual(delay.snapshot(), { entry: 0x28b6bc, remaining: 66 });
  for (let index = 0; index < 66; index++) assert.equal(delay.active(), true), delay.word();
  assert.equal(delay.active(), false);
  assert.throws(() => delay.word(), /no active service/);
  serviceCore.io[0x0c] = 0x2000;
  assert.throws(() => delay.begin(1, 45), /default VM clock divider/);
});
