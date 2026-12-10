// Original SN95303 ROM storage ABI. The SD controller is the only path to
// backing sectors. Do not use the SDK's private FS_FILE or host path lookup.
import { romFileFormat } from '../file.ts';
import { sdRomEntries, sdRomServiceByEntry as sdServiceByEntry } from './sd-abi.ts';
import { fatDirectorySectors, fatDirectoryLba, findFatDirectoryEntry, nextFatDirectoryEntry } from './fat-directory.mjs';
import { stockModeName } from './file-modes.mjs';

const SD_ROM_ENTRIES = sdRomEntries;
export { sdRomEntries as SD_ROM_ENTRIES, sdServiceByEntry };

// Reuse the chip contract rather than the authored firmware's private layout.
const FILE = {
  ...romFileFormat.fields,
  first: romFileFormat.fields.firstCluster,
  cluster: romFileFormat.fields.currentCluster,
  metadataWords: romFileFormat.metadataWords
};
const WRAM_END = 0x4000,
  SECTOR_WORDS = 256;

export function createOriginalSdHle(core, sd, readProgramWord = () => undefined) {
  const RAM = 1,
    VOLUME = 0x3ad2,
    BOOT_BUFFER = 0x39bd;
  const rd = (a) => core.s9_read(RAM, a);
  const put = (a, value) => core.s9_write(RAM, a, value);
  const reg = (a) => sd.read(RAM, a);
  const write = (a, value) => sd.write(RAM, a, value);
  let card = null,
    volume = null,
    lastFileRead = null;
  const get32 = (address) => rd(address) + rd(address + 1) * 65536;
  const put32 = (address, value) => {
    put(address, value & 65535);
    put(address + 1, value >>> 16);
  };
  const sectorAddress = (lba) => (card.kind === 3 ? lba : lba * 512);
  function command(cmd, arg = 0) {
    write(0xf000, arg & 0xffff);
    write(0xf001, arg >>> 16);
    write(0xf002, cmd);
    write(0xf007, 4);
    if (!(reg(0xf007) & 0x10)) return null;
    return { tag: reg(0xf002), high: reg(0xf001), low: reg(0xf000) };
  }
  function init() {
    // The native fixture uses SP+0x20 for the four-word SCR DMA.
    const scrBuffer = core.s9_read(2, 0x18) + 0x20;
    if (scrBuffer + 4 > WRAM_END) return null;
    card = volume = null;
    put(0x7e7, 0);
    if (!command(0)) return 5;
    const check = command(8, 0x1aa);
    if (check?.tag !== 8 || check.low !== 0x1aa) return 5;
    if (!command(55)) return 5;
    const ocr = command(41, 0x40ff8000);
    if (!(ocr?.high & 0x8000)) return 5;
    if (!command(2)) return 5;
    for (let i = 0; i < 3; i++) write(0xf01f, 0);
    const rca = command(3)?.high;
    if (!rca || !command(9, rca * 65536)) return 5;
    // Long-response chunks contain the CSD bytes in 4+5+5+2 order.
    const c = [reg(0xf001) >>> 8, reg(0xf001) & 255, reg(0xf000) >>> 8, reg(0xf000) & 255];
    for (const n of [5, 5, 2]) {
      write(0xf01f, 0);
      c.push(...[reg(0xf002), reg(0xf001) >>> 8, reg(0xf001) & 255, reg(0xf000) >>> 8, reg(0xf000) & 255].slice(0, n));
    }
    const kind = ocr.high & 0x4000 ? 3 : 2;
    const count =
      kind === 3
        ? ((((c[7] & 63) << 16) | (c[8] << 8) | c[9]) + 1) * 1024
        : ((((c[6] & 3) << 10) | (c[7] << 2) | (c[8] >>> 6)) + 1) * 2 ** ((((c[9] & 3) << 1) | (c[10] >>> 7)) + 2 + (c[5] & 15) - 9);
    if (count !== sd.snapshot().geometry.sectorCount) throw Error('SD CSD disagrees with controller geometry');
    if (command(7, rca * 65536)?.low !== 0x0700) return 6;
    if (!command(55, rca * 65536) || !command(6, 2) || !command(55, rca * 65536) || !command(51)) return 5;
    transfer(0x0b00, scrBuffer, 8, null);
    if (reg(0xf005) !== 2) return 5;
    put(0x7d9, rca);
    for (let i = 0; i < 8; i++) put(0x7da + i, (c[14 - 2 * i] << 8) | c[15 - 2 * i]);
    put32(0x7e2, count);
    put(0x7e5, 3); // Observed successful four-bit bus profile.
    put(0x7e6, 1);
    put(0x7e7, kind);
    card = { rca, count, kind };
    return 0;
  }
  function transfer(opcode, buffer, bytes, arg) {
    if (arg !== null) {
      write(0xf000, arg & 0xffff);
      write(0xf001, arg >>> 16);
    }
    const writing = (opcode & 0x0800) === 0;
    write(0xf005, 0xffff);
    write(0xf008, bytes - 1);
    write(writing ? 0xf103 : 0xf100, buffer);
    write(writing ? 0xf104 : 0xf101, bytes / 2 - 1);
    write(writing ? 0xf105 : 0xf102, 0x8000);
    write(0xf003, opcode);
  }
  function sector(buffer, lba, writing = false) {
    if (!card || (writing && !sd.canWrite) || buffer + SECTOR_WORDS > WRAM_END || lba >= card.count) return 1;
    transfer(writing ? 0x000a : 0x080a, buffer, 512, sectorAddress(lba));
    if (!(reg(0xf005) & 2)) throw Error('deferred SD DMA is outside the synchronous ROM HLE profile');
    return reg(0xf005) & 0x10 ? 1 : 0;
  }
  function stream(writing, count, phase, buffer, low, high) {
    if (count !== 1 || phase < 1 || phase > 3) return null;
    if (!card || (writing && !sd.canWrite) || buffer + SECTOR_WORDS > WRAM_END) return 1;
    const start = phase === 1;
    const lba = start ? low + high * 65536 : sd.snapshot().state[writing ? 'writeStream' : 'readStream']?.nextLBA;
    if (lba === undefined || lba >= card.count) return 1;
    const opcode = (writing ? 0 : 0x0800) | (start ? 8 : phase === 3 ? 2 : 0);
    transfer(opcode, buffer, 512, start ? sectorAddress(lba) : null);
    return reg(0xf005) === 2 ? 0 : 1;
  }
  function stopStream(low, high, cmd) {
    if (low || high || cmd !== 12) return null;
    if (!card || !command(12)) return 5;
    write(0xf007, 8);
    return reg(0xf007) & 0x10 ? 0 : 5;
  }
  function mount() {
    volume = null;
    if (!card) return 1;
    if (sector(BOOT_BUFFER, 0) !== 0) return 1;
    const u8 = (off) => (rd(BOOT_BUFFER + (off >> 1)) >>> ((off & 1) * 8)) & 255;
    const u16 = (off) => u8(off) + u8(off + 1) * 256;
    const u32 = (off) => u16(off) + u16(off + 2) * 65536;
    if (u16(510) !== 0xaa55) return 1;
    let start = 0,
      limit = card.count;
    if (u16(11) !== 512) {
      const parts = [446, 462, 478, 494].filter((off) => [4, 6, 14].includes(u8(off + 4)));
      if (parts.length !== 1) return 1;
      const p = parts[0];
      start = u32(p + 8);
      limit = u32(p + 12);
      if (!start || !limit || start + limit > card.count || sector(BOOT_BUFFER, start) !== 0) return 1;
    }
    const spc = u8(13),
      reserved = u16(14),
      fats = u8(16),
      entries = u16(17);
    const small = u16(19),
      total32 = u32(32),
      total = small || total32,
      fatSectors = u16(22);
    const fat = start + reserved,
      root = fat + fats * fatSectors,
      data = root + Math.ceil(entries / 16);
    const clusters = Math.floor((start + total - data) / spc);
    if (
      u16(510) !== 0xaa55 ||
      u16(11) !== 512 ||
      !spc ||
      spc & (spc - 1) ||
      !reserved ||
      fats !== 2 ||
      !entries ||
      !fatSectors ||
      total > limit ||
      clusters < 4085 ||
      clusters >= 65525 ||
      clusters + 2 > fatSectors * 256
    )
      return 1;
    const log = Math.log2(spc);
    const words = [512, spc, reserved, fats, entries, small, fatSectors, total32 & 65535, total32 >>> 16, 0, 0, 0, 0, 0, 0, 0xaa55, 0, 9, 9 + log, log];
    for (const lba of [start, fat, fat + fatSectors, root, data]) words.push(lba & 65535, lba >>> 16);
    words.forEach((word, i) => put(VOLUME + i, word));
    volume = { start, fat, root, data, clusters, spc, entries };
    return 0;
  }
  // The observed two-byte FAT16 path sets one bit for a FAT sector with
  // free entries. Its scan intentionally leaves the two trailing FAT sectors.
  function scanFreeClusters() {
    if (!volume || rd(0x3ac2) !== 0) return null;
    const bitmap = rd(0x3abd),
      words = rd(0x3abe);
    const sectors = rd(VOLUME + 6) - 2;
    if (
      !bitmap ||
      !words ||
      bitmap + words > WRAM_END ||
      sectors < 1 ||
      sectors > words * 16 ||
      (bitmap < BOOT_BUFFER + SECTOR_WORDS && BOOT_BUFFER < bitmap + words)
    )
      return null;
    for (let i = 0; i < words; i++) put(bitmap + i, 0);
    for (let index = 0; index < sectors; index++) {
      if (stream(false, 1, index === 0 ? 1 : 2, BOOT_BUFFER, volume.fat & 65535, volume.fat >>> 16)) {
        stopStream(0, 0, 12);
        return 1;
      }
      for (let n = index === 0 ? 2 : 0; n < SECTOR_WORDS; n++) {
        const cluster = index * SECTOR_WORDS + n;
        if (cluster >= volume.clusters + 2) break;
        if (rd(BOOT_BUFFER + n) !== 0) continue;
        const at = bitmap + (index >>> 4);
        put(at, rd(at) | (1 << (index & 15)));
        break;
      }
    }
    return stopStream(0, 0, 12) === 0 ? 0 : 1;
  }
  function fileOpen(handle) {
    return handle !== 0 && handle + FILE.metadataWords <= WRAM_END && rd(handle + FILE.open) !== 0;
  }
  const SEEK_TABLE_WORDS = romFileFormat.seekTableWords,
    SEEK_ANCHOR_BYTES = 0x2000000;
  const overlaps = (a, n, b, m) => a < b + m && b < a + n;
  const validCluster = (c) => c >= 2 && c < 0xfff0 && c < volume.clusters + 2;
  function fatNext(cluster, cachedSector = -1) {
    const lba = volume.fat + (cluster >>> 8);
    if (lba !== cachedSector && sector(BOOT_BUFFER, lba)) return null;
    return { cluster: rd(BOOT_BUFFER + (cluster & 255)), lba };
  }
  const nextDirectoryCluster = (cluster) => fatNext(cluster)?.cluster;
  function directoryCapacity(first) {
    let cached = -1;
    return fatDirectorySectors(volume, first, (cluster) => {
      const next = fatNext(cluster, cached);
      if (!next) return undefined;
      cached = next.lba;
      return next.cluster;
    });
  }
  const usableOutput = (address, words) => address > 0 && address + words <= WRAM_END && !overlaps(address, words, BOOT_BUFFER, SECTOR_WORDS);
  const registerPair = (value) => ({ r0: value & 0xffff, r1: value >>> 16 });
  function readPath(low, high) {
    const units = [];
    for (let i = 0; i <= 259; i++) {
      const word = low + i + (high & 0xff) * 65536;
      const ch = high === 0x8000 ? (word < WRAM_END ? rd(word) : undefined) : high <= 0xff ? readProgramWord(word) : undefined;
      if (ch === undefined) return null;
      if (ch === 0) return String.fromCharCode(...units);
      units.push(ch);
    }
    return null;
  }
  function directorySector(lba) {
    if (sector(BOOT_BUFFER, lba)) return null;
    const bytes = new Uint8Array(512);
    for (let i = 0; i < SECTOR_WORDS; i++) {
      const word = rd(BOOT_BUFFER + i);
      bytes[2 * i] = word;
      bytes[2 * i + 1] = word >>> 8;
    }
    return bytes;
  }
  function resolvePath(parentOut, leafOut, low, high) {
    if (!volume || !usableOutput(parentOut, 2) || !usableOutput(leafOut, 2) || overlaps(parentOut, 2, leafOut, 2)) return null;
    const path = readPath(low, high);
    if (path === null) return null;
    let first = 0,
      sectors = directoryCapacity(first);
    // The ROM treats the first backslash as the volume separator, even
    // without a device prefix. It leaves an unqualified basename untouched.
    let cursor = path.indexOf('\\') + 1;
    for (let end = path.indexOf('\\', cursor); end >= 0; end = path.indexOf('\\', cursor)) {
      const found = findFatDirectoryEntry(volume, first, sectors, path.slice(cursor, end), true, directorySector, nextDirectoryCluster);
      if (!found || !validCluster(found.cluster)) {
        sectors = 0;
        break;
      }
      first = found.cluster;
      sectors = directoryCapacity(first);
      cursor = end + 1;
      if (!sectors) break;
    }
    put32(parentOut, first);
    put32(leafOut, high * 65536 + low + cursor);
    return registerPair(sectors);
  }
  function lookupFile(slotOut, sectorsLo, sectorsHi, clusterLo, clusterHi, entryOut, low, high) {
    if (!volume || clusterHi || !usableOutput(slotOut, 2) || !usableOutput(entryOut, 16) || overlaps(slotOut, 2, entryOut, 16)) return null;
    const name = readPath(low, high);
    if (name === null) return null;
    const found = findFatDirectoryEntry(volume, clusterLo, sectorsLo + sectorsHi * 65536, name, false, directorySector, nextDirectoryCluster);
    if (!found) return registerPair(0xffffffff);
    const { raw, slot, cluster } = found;
    for (let i = 0; i < 16; i++) put(entryOut + i, raw[2 * i] | (raw[2 * i + 1] << 8));
    put32(slotOut, slot);
    return registerPair(cluster);
  }
  function pathMedia(deviceCount, low, high) {
    const path = readPath(low, high);
    if (path === null || deviceCount > 3) return null;
    const separator = path.indexOf(':');
    if (separator < 0) return { r0: 0, r1: 0 };
    const prefix = path.slice(0, separator),
      names = ['sd', 'xrom', 'sd2'].slice(0, deviceCount);
    const media = names.indexOf(prefix);
    let compared = 0;
    // The low-word result is the device index. The high word is the
    // preserved final text comparison character in this ROM path.
    for (const name of names) {
      let i = 0;
      while (i < name.length && name[i] === prefix[i]) i++;
      compared = path.charCodeAt(Math.min(i, Math.max(1, name.length - 1))) || 0;
      if (name === prefix) break;
    }
    return { r0: media < 0 ? 0xffff : media, r1: compared };
  }
  function openDirectory(low, high) {
    if (!volume) return null;
    const path = readPath(low, high),
      media = pathMedia(3, low, high);
    if (path === null || media === null || media.r0 > 0) return media?.r0 === 0xffff ? { r0: 0, r1: 0x8000 } : null;
    const table = 0x35d2,
      length = 0x57;
    const handle = [table, table + length].find((address) => !rd(address + 0x56));
    if (!handle) return { r0: 0, r1: 0x8000 };
    for (let offset = 0x44; offset < length; offset++) put(handle + offset, offset === 0x4f || offset === 0x50 ? 0xffff : 0);
    const start = path.indexOf('\\') + 1;
    const parts = path.slice(start).split('\\'),
      trailing = parts.at(-1) === '';
    if (trailing) parts.pop();
    let cluster = 0,
      capacity = directoryCapacity(cluster);
    for (const [index, name] of parts.entries()) {
      const leaf = findFatDirectoryEntry(volume, cluster, capacity, name, true, directorySector, nextDirectoryCluster);
      if (!leaf || !validCluster(leaf.cluster)) return { r0: 0, r1: 0x8000 };
      if (!trailing && index === parts.length - 1) {
        put32(handle + 0x45, cluster);
        put32(handle + 0x47, leaf.slot);
        put32(handle + 0x49, leaf.cluster);
      }
      cluster = leaf.cluster;
      capacity = directoryCapacity(cluster);
      if (!capacity) return { r0: 0, r1: 0x8000 };
    }
    if (trailing) put32(handle + 0x45, cluster);
    put32(handle + 0x53, capacity);
    put(handle + 0x56, 1);
    return { r0: handle, r1: 0x8000 };
  }
  function findDirectory(slotOut, sectorsLo, sectorsHi, clusterLo, clusterHi, low, high) {
    if (!volume || clusterHi || !usableOutput(slotOut, 2)) return null;
    const path = readPath(low, high);
    if (path === null) return null;
    const name = path.split(/[\\/]/, 1)[0];
    const entry = findFatDirectoryEntry(volume, clusterLo, sectorsLo + sectorsHi * 65536, name, true, directorySector, nextDirectoryCluster);
    if (!entry) return registerPair(0xffffffff);
    put32(slotOut, entry.slot);
    return registerPair(entry.cluster);
  }
  function directoryLba(sectorLo, sectorHi, clusterLo, clusterHi) {
    if (!volume || clusterHi) return null;
    const index = sectorLo + sectorHi * 65536;
    if (index >= volume.clusters * volume.spc) return registerPair(0);
    return registerPair(fatDirectoryLba(volume, clusterLo, index, nextDirectoryCluster) ?? 0);
  }
  function directoryClusterAt(indexLo, indexHi, firstLo, firstHi) {
    if (!volume || firstHi || indexHi || !validCluster(firstLo) || indexLo >= volume.clusters) return null;
    const cluster = walkChain(firstLo, indexLo);
    return registerPair(cluster ?? 0xffffffff);
  }
  const validDirectory = (handle) => [0x35d2, 0x3629].includes(handle) && rd(handle + 0x56) === 1;
  function nextDirectory(handle) {
    if (!volume || !validDirectory(handle)) return { r0: 0, r1: 0x8000 };
    const cap = get32(handle + 0x53),
      first = get32(handle + 0x49) || get32(handle + 0x45);
    if (!cap || cap > volume.clusters * volume.spc) return null;
    const item = nextFatDirectoryEntry(volume, first, cap, get32(handle + 0x51), directorySector, nextDirectoryCluster);
    if (!item) {
      put32(handle + 0x4b, 0);
      put32(handle + 0x51, 512 * cap);
      return { r0: 0, r1: 0x8000 };
    }
    const view = new DataView(item.raw.buffer, item.raw.byteOffset, item.raw.byteLength);
    const leaf = item.name;
    if (!leaf.length || leaf.length > 64 || view.getUint16(20, true)) return null;
    put32(handle, view.getUint16(26, true));
    for (let i = 0; i < 65; i++) put(handle + 2 + i, leaf.charCodeAt(i) || 0);
    put(handle + 0x43, item.raw[11]);
    put32(handle + 0x4b, first);
    put32(handle + 0x4d, item.lba);
    put32(handle + 0x4f, item.byte / 32);
    put32(handle + 0x51, item.byte + 32);
    return { r0: handle, r1: 0x8000 };
  }
  function openFile(modeLow, modeHigh, pathLow, pathHigh) {
    const mode = readPath(modeLow, modeHigh),
      path = readPath(pathLow, pathHigh);
    if (!volume || mode === null || path === null) return null;
    if (pathMedia(3, pathLow, pathHigh)?.r0 !== 0) return null;
    const canRead = mode === 'r' || mode === 'rb';
    const rejectWrite = ['w', 'w+', 'wb', 'wb+'].includes(mode) && !sd.canWrite;
    if (!canRead && !rejectWrite) return null;
    const handle = [0x3680, 0x3793, 0x38a6].find((address) => !rd(address + FILE.open));
    const failure = { r0: 0, r1: 0x8000 };
    if (!handle) return failure;
    let parent = 0,
      capacity = directoryCapacity(0);
    const parts = path.slice(path.indexOf('\\') + 1).split('\\'),
      fileName = parts.pop();
    for (const name of parts) {
      const entry = findFatDirectoryEntry(volume, parent, capacity, name, true, directorySector, nextDirectoryCluster);
      if (!entry || !validCluster(entry.cluster)) return failure;
      parent = entry.cluster;
      capacity = directoryCapacity(parent);
    }
    const entry = findFatDirectoryEntry(volume, parent, capacity, fileName, false, directorySector, nextDirectoryCluster);
    if (!entry || rejectWrite) return failure;
    const data = new DataView(entry.raw.buffer, entry.raw.byteOffset, entry.raw.byteLength);
    const size = data.getUint32(28, true);
    if (buildSeekTable(entry.cluster, 0, size & 0xffff, size >>> 16, handle + FILE.seekTable, 0)) return failure;
    for (let i = 0; i < FILE.metadataWords; i++) put(handle + i, 0);
    put32(handle + 1, parent);
    put32(handle + 3, entry.slot);
    put32(handle + FILE.first, entry.cluster);
    put32(handle + 9, 0xffffffff);
    put32(handle + FILE.size, size);
    put(handle + FILE.open, 1);
    put(handle + 17, entry.raw[11]);
    put(handle + FILE.flags, mode === 'r' ? 1 : 17);
    return { r0: handle, r1: 0x8000 };
  }
  function deletePath(low, high) {
    if (!volume || sd.canWrite) return null;
    const name = readPath(low, high);
    if (name === null || pathMedia(3, low, high)?.r0 !== 0) return null;
    const parts = name.slice(name.indexOf('\\') + 1).split('\\');
    const file = parts.pop();
    if (!file) return null;
    let parent = 0;
    let capacity = directoryCapacity(parent);
    for (const directory of parts) {
      const found = findFatDirectoryEntry(volume, parent, capacity, directory, true, directorySector, nextDirectoryCluster);
      if (!found) return 0;
      if (!validCluster(found.cluster)) return null;
      parent = found.cluster;
      capacity = directoryCapacity(parent);
      if (!capacity) return null;
    }
    // Scope this service to the observed absent-cache-file branch. A present
    // path still requires an independently verified write and cache contract.
    return findFatDirectoryEntry(volume, parent, capacity, file, false, directorySector, nextDirectoryCluster) ? null : 0;
  }
  function walkChain(first, steps, visit = () => {}) {
    const seen = new Set([first]);
    let cluster = first,
      cached = -1;
    for (let index = 1; index <= steps; index++) {
      const next = fatNext(cluster, cached);
      if (!next || !validCluster(next.cluster) || seen.has(next.cluster)) return null;
      ({ cluster, lba: cached } = next);
      seen.add(cluster);
      visit(cluster, index);
    }
    return cluster;
  }
  function buildSeekTable(firstLo, firstHi, sizeLo, sizeHi, destination, media) {
    const size = sizeLo + sizeHi * 65536;
    if (
      !volume ||
      media !== 0 ||
      destination === 0 ||
      destination + SEEK_TABLE_WORDS > WRAM_END ||
      overlaps(destination, SEEK_TABLE_WORDS, BOOT_BUFFER, SECTOR_WORDS)
    )
      return null;
    if (size && (firstHi || !validCluster(firstLo))) return null;
    const anchors = [firstLo];
    if (size >= SEEK_ANCHOR_BYTES) {
      const clusterBytes = volume.spc * 512;
      const clusters = Math.ceil(size / clusterBytes);
      const stride = SEEK_ANCHOR_BYTES / clusterBytes;
      if (clusters > volume.clusters) return 1;
      if (
        walkChain(firstLo, clusters - 1, (cluster, index) => {
          if (index % stride === 0) anchors.push(cluster);
        }) === null
      )
        return 1;
      put32(0x7ce, clusters);
    }
    for (let i = 0; i < SEEK_TABLE_WORDS; i++) put(destination + i, 0);
    anchors.forEach((cluster, index) => put32(destination + index * 2, cluster));
    put(0x7cb, size < SEEK_ANCHOR_BYTES ? 0 : anchors.length);
    return 0;
  }
  function seek(origin, low, high, handle) {
    if (!fileOpen(handle)) return 0;
    if (!volume || rd(handle + FILE.media) !== 0 || rd(handle + FILE.flags) !== 1 || handle + FILE.seekTable + SEEK_TABLE_WORDS > WRAM_END) return null;
    const size = get32(handle + FILE.size);
    const offset = (high * 65536 + low) | 0;
    const position = origin === 1 ? get32(handle + FILE.position) + offset : offset;
    if (origin > 1 || position < 0 || position % 512 || position > size) {
      put(handle + FILE.error, 0xffd0);
      return 0;
    }
    if (overlaps(handle, FILE.seekTable + SEEK_TABLE_WORDS, BOOT_BUFFER, SECTOR_WORDS)) return null;
    const anchorIndex = Math.floor(position / SEEK_ANCHOR_BYTES);
    const table = handle + FILE.seekTable;
    const anchor = get32(table + 2 * anchorIndex);
    const steps = Math.floor((position % SEEK_ANCHOR_BYTES) / (512 * volume.spc));
    const cluster = anchorIndex < SEEK_TABLE_WORDS / 2 && validCluster(anchor) ? walkChain(anchor, steps) : null;
    if (cluster === null) {
      put(handle + FILE.error, 0xffa0);
      return 0;
    }
    put32(handle + FILE.position, position);
    put32(handle + FILE.cluster, cluster);
    put(handle + FILE.error, 0);
    return 1;
  }
  function read512(handle, buffer) {
    lastFileRead = null;
    if (!fileOpen(handle)) return 0;
    // Media zero and a read-only handle are the observed profile.
    const flags = rd(handle + FILE.flags);
    if (!(flags & 1)) {
      put(handle + FILE.error, 0xffc0);
      return 0;
    }
    if (flags !== 1 || rd(handle + FILE.media) !== 0) return null;
    const position = get32(handle + FILE.position),
      size = get32(handle + FILE.size);
    if (position >= size) {
      put(handle + FILE.error, 0xfff0);
      return 0;
    }
    if (!volume || position % 512 || buffer + SECTOR_WORDS > WRAM_END || (buffer < handle + FILE.metadataWords && handle < buffer + SECTOR_WORDS)) return null;
    const sectorInFile = position / 512,
      withinCluster = sectorInFile % volume.spc;
    const needsNext = withinCluster + 1 === volume.spc && position + 512 < size;
    if (
      needsNext &&
      ((buffer < BOOT_BUFFER + SECTOR_WORDS && BOOT_BUFFER < buffer + SECTOR_WORDS) ||
        (handle < BOOT_BUFFER + SECTOR_WORDS && BOOT_BUFFER < handle + FILE.metadataWords))
    )
      return null;
    const storedCluster = get32(handle + FILE.cluster);
    const current = storedCluster || (position === 0 ? get32(handle + FILE.first) : 0);
    if (!validCluster(current)) return null;
    const lba = volume.data + (current - 2) * volume.spc + withinCluster;
    // A failed DMA leaves the original handle position unchanged.
    if (sector(buffer, lba)) {
      put(handle + FILE.error, 0xffa0);
      return 0;
    }
    const controller = sd.lastDma();
    if (needsNext) {
      const next = fatNext(current)?.cluster;
      if (!validCluster(next) || next === current) {
        put(handle + FILE.error, 0xffa0);
        return 0;
      }
      put32(handle + FILE.cluster, next);
    } else if (position === 0 && !storedCluster) put32(handle + FILE.cluster, current);
    put32(handle + FILE.position, Math.min(position + 512, size));
    lastFileRead = { handle, buffer, position, bytes: Math.min(512, size - position), lba, controllerId: controller.id };
    return 1;
  }
  return {
    call(entry, args) {
      const four = entry === SD_ROM_ENTRIES.readSector || entry === SD_ROM_ENTRIES.writeSector;
      const service = sdServiceByEntry.get(entry);
      if (!service || args.length !== service.words) return null;
      if (entry === SD_ROM_ENTRIES.closeDirectory) {
        const [handle] = args;
        if (!handle) return 0;
        if (![0x35d2, 0x3629].includes(handle)) return null;
        if (!rd(handle + 0x56)) return 0;
        put(handle + 0x56, 0);
        return 1;
      }
      if (entry === SD_ROM_ENTRIES.directoryExtension) {
        const [destination, handle] = args;
        if (!usableOutput(destination, 4) || !validDirectory(handle)) return null;
        if (rd(handle + 0x43) & 0x18) return 0;
        const filename = readPath(handle + 2, 0x8000);
        if (filename === null) return null;
        const ext = filename.includes('.') ? filename.split('.').at(-1) : '';
        for (let i = 0; i < 4; i++) put(destination + i, ext.charCodeAt(i) || 0);
        return 1;
      }
      if (entry === SD_ROM_ENTRIES.pathMedia) return pathMedia(...args);
      if (entry === SD_ROM_ENTRIES.pathLength) return readPath(...args)?.length ?? null;
      if (entry === SD_ROM_ENTRIES.pathCompare) {
        const [count, bLow, bHigh, aLow, aHigh] = args;
        const a = stockModeName(aLow, aHigh) ?? readPath(aLow, aHigh),
          b = stockModeName(bLow, bHigh) ?? readPath(bLow, bHigh);
        if (a === null || b === null || count > 260) return null;
        let compared = 0;
        for (let i = 0; i < count; i++) {
          const left = a.charCodeAt(i) || 0,
            right = b.charCodeAt(i) || 0;
          compared = right;
          if (left !== right) return { r0: left < right ? 0xffff : 1, r1: compared };
          if (!left) break;
        }
        return { r0: 0, r1: compared };
      }
      if (entry === SD_ROM_ENTRIES.pathShortName) {
        const [low, high, destination] = args,
          path = readPath(low, high);
        if (path === null || !usableOutput(destination, 12)) return null;
        // This covers the stock directories and ordinary ASCII 8.3 names.
        // Do not infer the lossy alias flags for spaces, long names or Unicode.
        const parts = /^([A-Za-z0-9_~\-]{1,8})(?:\.([A-Za-z0-9_~\-]{1,3}))?$/.exec(path);
        if (!parts) return null;
        const [, stem, extension = ''] = parts;
        const short = stem.toUpperCase().padEnd(8) + extension.toUpperCase().padEnd(3);
        for (let i = 0; i < 11; i++) put(destination + i, short.charCodeAt(i));
        put(destination + 11, 0);
        return /[a-z]/.test(stem) && /[A-Z]/.test(stem) ? 4 : 0;
      }
      if (entry === SD_ROM_ENTRIES.pathCopyName) {
        const [count, low, high, destination] = args,
          path = readPath(low, high);
        if (path === null || count > 64 || count > path.length || !usableOutput(destination, count + 1)) return null;
        const name = path.slice(0, count).trim();
        if (/[\u0000-\u001f"*\/:<>?\\|]/.test(name)) return 0xffff;
        for (let i = 0; i < name.length; i++) put(destination + i, name.charCodeAt(i));
        return name.length;
      }
      if (entry === SD_ROM_ENTRIES.pathCopyBounded) {
        const [length, source, high, target] = args;
        if (!length || high !== 0x8000 || !usableOutput(target, length) || source + length > WRAM_END || overlaps(target, length, source, length)) return null;
        let ended = false;
        for (let i = 0; i < length; i++) {
          const value = ended ? 0 : rd(source + i);
          ended ||= !value;
          put(target + i, value);
        }
        return { r0: target, r1: 0x8000 };
      }
      if (entry === SD_ROM_ENTRIES.pathFindCharacter) {
        const [character, low, high] = args,
          path = high === 0x28 && [0xbfb6, 0xbfc0].includes(low) ? (low === 0xbfb6 ? '"\\/:*?<>|' : '+,;=[]') : readPath(low, high);
        if (path === null) return null;
        const index = path.indexOf(String.fromCharCode(character));
        return registerPair(index < 0 ? 0 : low + high * 65536 + index);
      }
      if (entry === SD_ROM_ENTRIES.pathModeMatch) {
        const [expectedLow, expectedHigh, inputLow, inputHigh] = args;
        const expected = stockModeName(expectedLow, expectedHigh) ?? readPath(expectedLow, expectedHigh);
        const input = readPath(inputLow, inputHigh);
        if (expected === null || input === null) return null;
        return expected === input ? 0 : 1;
      }
      if (entry === SD_ROM_ENTRIES.fileError) return fileOpen(args[0]) ? rd(args[0] + FILE.error) : 0xffff;
      return sd.fromHle(() => {
        if (entry === SD_ROM_ENTRIES.nextDirectory) return nextDirectory(...args);
        if (entry === SD_ROM_ENTRIES.openFile) return openFile(...args);
        if (entry === SD_ROM_ENTRIES.deletePath) return deletePath(...args);
        if (entry === SD_ROM_ENTRIES.closeFile || entry === SD_ROM_ENTRIES.releaseFile) {
          const [handle] = args;
          // 288D74 is the final release after the guest wrapper flushes
          // cache. Its read-only path only clears FS_FILE.open.
          if (entry === SD_ROM_ENTRIES.releaseFile && !fileOpen(handle)) return null;
          if (!fileOpen(handle)) return 0;
          if (rd(handle + FILE.flags) !== 1 || rd(handle + FILE.media) !== 0 || rd(0x3ac2)) return null;
          put(handle + FILE.open, 0);
          return 1;
        }
        if (entry === SD_ROM_ENTRIES.openDirectory) return openDirectory(...args);
        if (entry === SD_ROM_ENTRIES.stopStream) return stopStream(...args);
        if (entry === SD_ROM_ENTRIES.readStream || entry === SD_ROM_ENTRIES.writeStream) {
          return stream(entry === SD_ROM_ENTRIES.writeStream, ...args);
        }
        if (entry === SD_ROM_ENTRIES.readStreamForMedia) {
          const [phase, buffer, low, high, media] = args;
          if (media !== 0) return null;
          const result = stream(false, 1, phase, buffer, low, high);
          if (result !== 1 || stopStream(0, 0, 12) !== 0) return result;
          put(0x3ac2, 0);
          return result;
        }
        if (entry === SD_ROM_ENTRIES.seek) return seek(...args);
        if (entry === SD_ROM_ENTRIES.refreshFileCluster) {
          const [anchorTable, handle] = args;
          if (!volume || !fileOpen(handle) || rd(handle + FILE.media) || anchorTable !== handle + FILE.seekTable) return null;
          const position = get32(handle + FILE.position);
          const index = Math.floor(position / SEEK_ANCHOR_BYTES);
          if (position >= get32(handle + FILE.size) || index >= SEEK_TABLE_WORDS / 2) return 0;
          const first = index === 0 ? get32(handle + FILE.first) : get32(handle + FILE.seekTable + index * 2);
          const skip = Math.floor((position % SEEK_ANCHOR_BYTES) / (volume.spc * 512));
          const cluster = validCluster(first) ? walkChain(first, skip) : null;
          put32(handle + FILE.cluster, cluster ?? 0);
          return Number(cluster !== null);
        }
        if (entry === SD_ROM_ENTRIES.buildSeekTable) return buildSeekTable(...args);
        if (entry === SD_ROM_ENTRIES.read512) return read512(...args);
        if (args.at(-1) !== 0) return null;
        if (entry === SD_ROM_ENTRIES.findDirectory) return findDirectory(...args);
        if (entry === SD_ROM_ENTRIES.directoryLba) return directoryLba(...args);
        if (entry === SD_ROM_ENTRIES.directoryClusterAt) return directoryClusterAt(...args);
        if (entry === SD_ROM_ENTRIES.resolvePath) return resolvePath(...args);
        if (entry === SD_ROM_ENTRIES.lookupFile) return lookupFile(...args);
        if (entry === SD_ROM_ENTRIES.scanFreeClusters) return scanFreeClusters();
        if (entry === SD_ROM_ENTRIES.cardInit) return init();
        if (entry === SD_ROM_ENTRIES.mount) return mount();
        if (entry === SD_ROM_ENTRIES.readDirectorySector) return 1 - sector(args[2], args[0] + args[1] * 65536);
        if (entry === SD_ROM_ENTRIES.readDirectoryClusterSector) {
          const [buffer, index, cluster, high] = args;
          if (!volume || high || !validCluster(cluster) || index >= volume.spc) return null;
          return 1 - sector(buffer, volume.data + (cluster - 2) * volume.spc + index);
        }
        if (four) return sector(args[0], args[1] + args[2] * 65536, entry === SD_ROM_ENTRIES.writeSector);
        if (entry === SD_ROM_ENTRIES.flushCache) {
          if (rd(0x3ac2) === 0) return 0;
          if (rd(0x3ac3) !== 0) return null; // Dirty FAT writeback needs a separate contract.
          const result = stopStream(0, 0, 12);
          if (result === 0) put(0x3ac2, 0);
          return result;
        }
        if (entry === SD_ROM_ENTRIES.volumeReset) {
          volume = null;
          for (let i = 0; i < 30; i++) put(VOLUME + i, 0);
        } else {
          for (const [address, value] of [
            [0x3abe, 0],
            [0x3ac0, 0xffff],
            [0x3ac1, 0xffff],
            [0x3ac2, 0],
            [0x3ac3, 0]
          ])
            put(address, value);
        }
        return 0;
      });
    },
    lastFileRead: () => lastFileRead && { ...lastFileRead },
    snapshot: () => ({ card: card && { ...card }, volume: volume && { ...volume } })
  };
}
