import assert from 'node:assert/strict';
import test from 'node:test';
import { albituzkaAliases, romServices } from '@inkwing/engine/rom/sn95303/services.js';
import {
  RETFF_OPCODE,
  RomHleUnsupportedError,
  readRomCallArguments,
  romReturnOpcode,
  writeRomRawU16Result
} from '@inkwing/engine/rom/sn95303/hle/frame.js';
import { createRomHleDispatcher } from '@inkwing/engine/rom/sn95303/hle/dispatcher.js';
import { sdRomArgumentWords, sdRomEntries, sdRomServiceByEntry } from '@inkwing/engine/rom/sn95303/hle/sd-abi.js';
import { createOriginalSdHle } from '@inkwing/engine/rom/sn95303/hle/sd.mjs';

function fakeCore(words = new Map()) {
  const registers = new Map([[18, 0]]);
  const stackPointer = 0x100;
  return {
    registers,
    s9_get(register) {
      assert.equal(register, 18);
      return registers.get(register) ?? 0;
    },
    s9_set(register, value) {
      registers.set(register, value);
    },
    s9_read(space, address) {
      if (space === 2) {
        assert.equal(address, 0x18);
        return stackPointer;
      }
      assert.equal(space, 1);
      return words.get(address) ?? 0;
    }
  };
}

test('ROM HLE reads far-call arguments without moving the stack pointer', () => {
  const stackPointer = 0x100;
  const core = fakeCore(new Map([
    [0xfa, 0x3100],
    [0xfb, 0x0011],
    [0xfc, 0x0022],
    [0xfd, 0],
    [0xfe, 0x4001],
    [0xff, 0x40]
  ]));
  assert.deepEqual(readRomCallArguments(core, 4), [0x3100, 0x11, 0x22, 0]);
  assert.throws(() => readRomCallArguments(core, 0x3fff), /exceed physical WRAM/);
  assert.throws(() => readRomCallArguments(core, -1), /nonnegative integer/);
});

test('ROM HLE dispatcher resolves only explicitly bound services', () => {
  const core = fakeCore();
  const calls = [];
  const dispatcher = createRomHleDispatcher({
    core,
    handlers: {
      'time.delay'(arguments_) {
        calls.push(arguments_);
        writeRomRawU16Result(core, 0x1234);
      }
    },
    onCall(event) {
      calls.push(event);
    }
  });

  assert.equal(dispatcher.supportedServices.length, 1);
  assert.equal(dispatcher.isSupported(romServices['time.delay'].entry), true);
  assert.equal(dispatcher.call(romServices['time.delay'].entry), RETFF_OPCODE);
  assert.deepEqual(calls, [
    { entry: 0x28b6bc, service: 'time.delay', arguments: [0] },
    [0]
  ]);
  assert.equal(core.registers.get(18), 0x1234);

  assert.equal(romReturnOpcode(0xff42), 0xff42);
  assert.equal(romReturnOpcode(undefined), RETFF_OPCODE);
});

test('unknown and unimplemented ROM entries fail closed with actionable diagnostics', () => {
  const core = fakeCore();
  const dispatcher = createRomHleDispatcher({ core, handlers: {} });

  assert.throws(() => dispatcher.call(0x1234), RomHleUnsupportedError);
  assert.throws(() => dispatcher.call(0x1234), /unknown fixed-ROM service entry/);
  assert.throws(() => dispatcher.call(romServices['audio.process'].entry), /no implemented HLE contract/);
  assert.equal(dispatcher.isSupported(0x1234), false);
});

test('ROM HLE dispatcher preserves handler failures instead of fabricating success', () => {
  const core = fakeCore();
  const dispatcher = createRomHleDispatcher({
    core,
    handlers: {
      'time.delay'() {
        throw Error('external output contract rejected');
      }
    }
  });

  assert.throws(() => dispatcher.call(romServices['time.delay'].entry), /external output contract rejected/);
});

test('Albituzka aliases stay attached to exact reviewed ROM services', () => {
  const aliases = Object.entries(albituzkaAliases);
  assert.equal(aliases.length, 11);
  const expectedNames = {
    'sd.readSector': 'read_sector(wDevice,dwSector,pData)',
    'file.read512': 'FS_FReadSector(pData,pFile)',
    'file.write512': 'FS_FWriteSector(pData,pFile)',
    'audio.status': 'MP3_GetStatus()',
    'audio.pause': 'MP3_Pause_OnOff(pauseOn)',
    'audio.setAttenuation': 'SD_DAC_Volume_Control_stk(wVolume)',
    'recording.adcIsr': 'SD_AD_ISR',
    'audio.dacIsr': 'SD_DA_ISR',
    'wav.status': 'IMAADPCM_GetStatus()',
    'time.delay': 'delay_ms(milliseconds)',
    'time.peerWait': 'nonabi_wait_multiples_of_1.4us(wCnt)_void'
  };
  for (const [id, alias] of aliases) {
    assert.ok(romServices[id]);
    assert.equal(alias.name, expectedNames[id]);
    assert.match(alias.evidence, /same-address/);
    assert.notEqual(alias.name.includes('auto_call'), true);
  }

  assert.equal(albituzkaAliases['sd.readSector'].name, 'read_sector(wDevice,dwSector,pData)');
  assert.equal(romServices['sd.readSector'].entry, 0x289919);
  assert.equal(albituzkaAliases['time.peerWait'].name, 'nonabi_wait_multiples_of_1.4us(wCnt)_void');
});

test('SN95303 SD ABI remains one board-independent argument-frame catalog', () => {
  assert.equal(Object.keys(sdRomEntries).length, 40);
  assert.equal(new Set(Object.values(sdRomEntries)).size, 40);
  assert.equal(sdRomEntries.seek, 0x287a77);
  assert.equal(sdRomArgumentWords.seek, 4);
  assert.equal(sdRomServiceByEntry.get(sdRomEntries.seek).name, 'seek');
  assert.equal(sdRomServiceByEntry.get(sdRomEntries.readSector).words, 4);

  const sharedNames = {
    'sd.volumeReset': 'volumeReset',
    'sd.cacheReset': 'cacheReset',
    'sd.cardInit': 'cardInit',
    'sd.mount': 'mount',
    'sd.readSector': 'readSector',
    'sd.writeSector': 'writeSector',
    'file.read512': 'read512',
    'file.close': 'closeFile',
    'file.error': 'fileError',
    'file.seek': 'seek',
    'file.buildSeekTable': 'buildSeekTable'
  };
  for (const [serviceId, sdName] of Object.entries(sharedNames)) {
    assert.equal(sdRomEntries[sdName], romServices[serviceId].entry);
    assert.equal(sdRomArgumentWords[sdName], romServices[serviceId].argumentWords);
  }
});

function sparseFat16(fileBytes) {
  const sectorCount = 8192;
  const fatLba = 1;
  const dataLba = 66;
  const sectors = new Map();
  const boot = new Uint8Array(512);
  const bpb = new DataView(boot.buffer);
  bpb.setUint16(11, 512, true);
  boot[13] = 1;
  bpb.setUint16(14, 1, true);
  boot[16] = 2;
  bpb.setUint16(17, 16, true);
  bpb.setUint16(19, sectorCount, true);
  bpb.setUint16(22, 32, true);
  bpb.setUint16(510, 0xaa55, true);
  sectors.set(0, boot);

  const fat = new Uint8Array(512);
  const chain = new DataView(fat.buffer);
  chain.setUint16(0, 0xfff8, true);
  chain.setUint16(2, 0xffff, true);
  chain.setUint16(4, 3, true);
  chain.setUint16(6, 0xffff, true);
  sectors.set(fatLba, fat);
  sectors.set(33, fat.slice());
  sectors.set(dataLba, fileBytes.slice(0, 512));
  sectors.set(dataLba + 1, fileBytes.slice(512));

  return {
    sectorCount,
    fatLba,
    dataLba,
    readSector(lba) {
      return sectors.get(lba)?.slice() ?? new Uint8Array(512);
    }
  };
}

function fakeSdCore() {
  const words = new Uint16Array(0x4000);
  return {
    words,
    s9_get() {
      return 0;
    },
    s9_set() {},
    s9_read(space, address) {
      if (space === 2) {
        assert.equal(address, 0x18);
        return 0x100;
      }
      assert.equal(space, 1);
      return words[address];
    },
    s9_write(space, address, value) {
      assert.equal(space, 1);
      words[address] = value & 0xffff;
    }
  };
}

function fakeSdController(core, disk) {
  const registers = new Uint16Array(0x10000);
  const csd = Uint8Array.from([0, 0x26, 0, 0x32, 0x5b, 0x59, 0x81, 0x1ff, 0xc0, 0, 0x7f, 0x80, 0x0a, 0x40, 0, 0xff]);
  let selected = false;
  let applicationCommand = false;
  let responseChunks = [];
  const respond = (tag, high = 0, low = 0) => {
    registers[0xf002] = tag;
    registers[0xf001] = high;
    registers[0xf000] = low;
  };
  const ready = () => {
    registers[0xf007] = (registers[0xf007] & ~0x1c) | 0x10;
  };
  const longResponse = (bytes) => {
    respond(0x3f, (bytes[0] << 8) | bytes[1], (bytes[2] << 8) | bytes[3]);
    responseChunks = [
      [bytes[4], (bytes[5] << 8) | bytes[6], (bytes[7] << 8) | bytes[8]],
      [bytes[9], (bytes[10] << 8) | bytes[11], (bytes[12] << 8) | bytes[13]],
      [bytes[14], bytes[15] << 8, 0]
    ];
  };
  function command() {
    const cmd = registers[0xf002];
    const argument = (registers[0xf001] << 16) | registers[0xf000];
    const wasApplicationCommand = applicationCommand;
    applicationCommand = false;
    responseChunks = [];
    if (cmd === 0) {
      selected = false;
      respond(0);
    } else if (cmd === 8) {
      respond(8, 0, 0x1aa);
    } else if (cmd === 55) {
      applicationCommand = true;
      respond(55, 0, selected ? 0x0920 : 0x0120);
    } else if (cmd === 41 && wasApplicationCommand) {
      respond(0x3f, 0x80ff, 0x8000);
    } else if (cmd === 2) {
      longResponse(Uint8Array.from([3, 0x50, 0x4c, 0x50, 0x45, 0x4e, 0x4c, 0x42, 0x10, 0, 0, 0, 1, 1, 0x21, 0xff]));
    } else if (cmd === 3) {
      respond(3, 0x1234, 0x0700);
    } else if (cmd === 9 && argument === 0x12340000) {
      longResponse(csd);
    } else if (cmd === 7 && argument === 0x12340000) {
      selected = true;
      respond(7, 0, 0x0700);
    } else if (cmd === 6 && wasApplicationCommand) {
      respond(6, 0, 0x0920);
    } else if (cmd === 51 && wasApplicationCommand) {
      respond(51, 0, 0x0900);
    } else if (cmd === 12) {
      respond(12, 0, 0x0b00);
    } else {
      throw Error(`fake SD controller has no command ${cmd}`);
    }
    ready();
  }
  function transfer(opcode) {
    if (opcode === 0x0b00) {
      const destination = core.s9_read(1, (core.s9_get(3) + 0x20) & 0xffff);
      for (let index = 0; index < 4; index++) core.s9_write(1, destination + index, [0, 5, 0, 0][index]);
    } else if (opcode === 0x080a) {
      const destination = registers[0xf100] + ((registers[0xf102] & 0x100) << 4);
      const lba = ((registers[0xf001] << 16) | registers[0xf000]) / 512;
      const bytes = disk.readSector(lba);
      for (let index = 0; index < 256; index++) {
        core.s9_write(1, destination + index, bytes[index * 2] | (bytes[index * 2 + 1] << 8));
      }
    } else {
      throw Error(`fake SD controller has no transfer 0x${opcode.toString(16)}`);
    }
    registers[0xf102] &= ~0x8000;
    registers[0xf003] = opcode;
    registers[0xf005] = 2;
  }
  return {
    canWrite: false,
    read(space, address) {
      assert.equal(space, 1);
      return registers[address];
    },
    write(space, address, value) {
      assert.equal(space, 1);
      registers[address] = value & 0xffff;
      if (address === 0xf007 && value & 4) command();
      if (address === 0xf01f && responseChunks.length) respond(...responseChunks.shift());
      if (address === 0xf003) transfer(value & 0xffff);
      return true;
    },
    fromHle(callback) {
      return callback();
    },
    lastDma() {
      return { id: 'core-test-controller' };
    },
    snapshot() {
      return { geometry: { sectorCount: disk.sectorCount } };
    }
  };
}

test('Core SD HLE mounts sparse FAT16 and follows the file chain without Platform', () => {
  const file = Uint8Array.from({ length: 1024 }, (_, index) => (index * 29 + 17) & 0xff);
  const disk = sparseFat16(file);
  const core = fakeSdCore();
  const storage = createOriginalSdHle(core, fakeSdController(core, disk));
  const handle = 0x2200;

  assert.equal(storage.call(sdRomEntries.volumeReset, [0]), 0);
  assert.equal(storage.call(sdRomEntries.cacheReset, [0]), 0);
  assert.equal(storage.call(sdRomEntries.cardInit, [0]), 0);
  assert.equal(storage.call(sdRomEntries.mount, [0]), 0);
  assert.deepEqual(storage.snapshot().volume, {
    start: 0,
    fat: disk.fatLba,
    root: 65,
    data: disk.dataLba,
    clusters: 8126,
    spc: 1,
    entries: 16
  });

  for (const [address, value] of [
    [handle + 5, 2],
    [handle + 7, 2],
    [handle + 13, 1024],
    [handle + 16, 1],
    [handle + 17, 32],
    [handle + 18, 1]
  ]) {
    core.words[address] = value;
  }
  assert.equal(storage.call(sdRomEntries.buildSeekTable, [2, 0, 1024, 0, handle + 19, 0]), 0);
  assert.equal(storage.call(sdRomEntries.seek, [0, 512, 0, handle]), 1);
  assert.equal(storage.call(sdRomEntries.read512, [handle, 0x2700]), 1);
  assert.deepEqual(
    Array.from(core.words.slice(0x2700, 0x2900)),
    Array.from({ length: 512 }, (_, index) => file[512 + index * 2] | (file[513 + index * 2] << 8))
  );
  assert.deepEqual([core.words[handle + 11], core.words[handle + 12]], [1024, 0]);
  assert.equal(storage.call(sdRomEntries.releaseFile, [handle]), 1);
  assert.equal(storage.call(0x1234, []), null);
  assert.equal(storage.call(sdRomEntries.read512, [handle]), null);
});
