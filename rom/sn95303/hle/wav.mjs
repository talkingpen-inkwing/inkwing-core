// 固定私有WAV ABI，输出仍为显式外部HAL。解析、状态和文件行为受ROM
// 差分约束；回调通过模型指令Callff交给客体CPU执行，不由host改PC。
import { enc } from '../../../compiler/encoder.ts';

export function createHleWav({
  core,
  read,
  write,
  files,
  result,
  program,
  privateFile,
  initCallback,
  stopCallback
}) {
  if (!Number.isInteger(privateFile) || privateFile < 19 || privateFile + 275 >= 0x4000) {
    throw Error('WAV HLE requires a private FS_FILE in physical WRAM');
  }
  if (!Number.isInteger(initCallback) || !Number.isInteger(stopCallback)) {
    throw Error('WAV HLE requires explicit guest callback vectors');
  }

  const ptr = privateFile;
  let active = false;
  let callback = null;
  const io = (address, value) => core.s9_write(2, address, value);

  function dac(selector, value) {
    io(0x4a, value);
    io(0x49, selector);
    io(0x49, 0x8000 | selector);
    io(0x49, selector);
  }

  function start(arguments_) {
    const [blockSize, transform, file] = arguments_;
    if (blockSize !== 30 || transform !== 0 || file !== ptr) {
      throw Error('WAV HLE supports only [30,0,private read-only FS_FILE]');
    }
    // END is supplied through the declared output HAL at library state3b31.
    // An old host-side session flag must not prevent the guest starting again.
    if (read(0x3b31) !== 0 || read(0x7f8) || read(0x7a1)) {
      throw Error('WAV HLE requires serial idle audio/recording context');
    }
    active = false;
    // The original parser first consumes one real file sector even for badRIFF.
    if (files.read512([ptr, 0x1000]) !== 1) {
      result(1);
      return;
    }

    const size = read(ptr + 13) + read(ptr + 14) * 65536;
    const bytes = files.readAt(ptr, 0, Math.min(60, size));
    const tag = (offset, length) => String.fromCharCode(...bytes.subarray(offset, offset + length));
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const headerMatches =
      bytes.length === 60 &&
      tag(0, 4) === 'RIFF' &&
      tag(8, 4) === 'WAVE' &&
      tag(12, 4) === 'fmt ' &&
      view.getUint32(16, true) === 20 &&
      view.getUint16(20, true) === 0x11 &&
      view.getUint16(22, true) === 1 &&
      view.getUint32(24, true) === 22050 &&
      view.getUint16(32, true) === 64 &&
      view.getUint16(34, true) === 4 &&
      view.getUint16(38, true) === 121 &&
      tag(40, 4) === 'fact' &&
      tag(52, 4) === 'data';
    if (!headerMatches || view.getUint32(4, true) + 8 > size || view.getUint32(56, true) % 64 || 60 + view.getUint32(56, true) > size)
      throw Error('WAV HLE covers the reviewed mono22050/64-byte IMA header layout only');

    if (view.getUint32(56, true) === 0) {
      result(1);
      return;
    }

    active = true;
    callback = 'init';
    write(0x3b31, 1);
    const initWords = [
      ...enc.imm(0, 0),
      enc.push(0),
      ...enc.imm(0, 5),
      enc.push(0),
      ...enc.far('call', initCallback),
      enc.pop(0),
      enc.pop(0),
      enc.retff
    ];
    return program(initWords, () => {
      callback = null;
      result(0);
    });
  }

  function stop() {
    if (!active || read(0x3b31) === 0) {
      active = false;
      result(0);
      return;
    }

    write(0x3b31, 2);
    callback = 'stop';
    const stopWords = [...enc.far('call', stopCallback), enc.retff];
    return program(stopWords, () => {
      callback = null;
      write(0x3b31, 0);
      files.close([ptr]);
      active = false;
      result(0);
    });
  }

  function outputMode(arguments_) {
    if (callback !== 'init' || arguments_[0] !== 5) {
      throw Error('WAV outputMode HLE requires the observed init callback/mode5');
    }
    io(0x4b, 0x250);
    result(0x250);
  }

  function outputInit(arguments_) {
    if (callback !== 'init' || arguments_[0] !== 0 || arguments_[1] !== 5) {
      throw Error('WAV outputInit HLE requires the observed [0,5] init callback');
    }
    // Observed DAC initialization transitions, summarized synchronously.
    // ROM's internal10/1600 delay loops are NOT timing-emulated here. This is
    // external output only, never original DAC IRQ/native PCM execution.
    io(0x4b, 0x200);
    io(0x20, 0);
    io(0x23, 1);
    io(0x20, 0x8000);
    io(0x49, 0);
    io(0x49, 0);
    dac(1, 39);
    io(0x4b, 0x208);
    io(0x4b, 0x200);
    for (let index = 0; index < 16; index++) {
      io(0x55, 0);
      io(0x56, 0);
    }
    io(0x4b, 0x200);
    io(0x4b, 0x200);
    io(0x4b, 0x250);
    io(0x4b, 0x8200);
    io(0x20, 0x8001);
    dac(1, 35);
    dac(2, 32);
    io(0x49, 0);
    io(0x49, 0);
    dac(0, 235);
    dac(0, 137);
    dac(0, 9);
    dac(3, 0);
    result(3);
  }

  function outputStop() {
    if (callback !== 'stop') throw Error('WAV outputStop HLE requires the active stop callback');
    io(0x49, 1);
    io(0x49, 1);
    dac(1, 39);
    io(0x20, 0);
    io(0x23, 1);
  }

  return {
    start,
    stop,
    outputMode,
    outputInit,
    outputStop,
    reset() {
      active = false;
      callback = null;
    },
    snapshot: () => ({
      active,
      callback,
      scope: 'private mono22050 IMA WAV parser/state + CPU-executed board callbacks; synchronous output helper register model; internal ROM DAC delay/IRQ/PCM not implemented',
      nativePcmValidated: false,
      physicalValidated: false
    })
  };
}
