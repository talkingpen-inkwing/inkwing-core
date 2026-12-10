// Parse FAT16 directory sectors already transferred by the virtual SD host.
// The caller owns the mount geometry and the WRAM/FAT-sector buffers.
const u16 = (bytes, at) => bytes[at] | (bytes[at + 1] << 8);
const fold = (s) => s.replace(/[a-z]/g, (c) => c.toUpperCase());
const longNamePositions = [1, 3, 5, 7, 9, 14, 16, 18, 20, 22, 24, 28, 30];
const validCluster = (volume, cluster) => cluster >= 2 && cluster < 0xfff0 && cluster < volume.clusters + 2;

export function fatDirectorySectors(volume, first, next) {
  if (!first) return volume.entries >>> 4;
  const seen = new Set();
  let cluster = first;
  while (validCluster(volume, cluster) && !seen.has(cluster)) {
    seen.add(cluster);
    cluster = next(cluster);
    if (cluster >= 0xfff8) return seen.size * volume.spc;
  }
  return 0;
}

export function fatDirectoryLba(volume, first, index, next) {
  if (index < 0 || !Number.isSafeInteger(index)) return null;
  if (!first) return index < volume.entries >>> 4 ? volume.root + index : null;
  const seen = new Set();
  for (let i = 0; i < Math.floor(index / volume.spc); i++) {
    if (!validCluster(volume, first) || seen.has(first)) return null;
    seen.add(first);
    first = next(first);
  }
  return validCluster(volume, first) && !seen.has(first) ? volume.data + (first - 2) * volume.spc + (index % volume.spc) : null;
}

function shortName(raw) {
  const base = raw.slice(0, 8);
  if (base[0] === 5) base[0] = 0xe5;
  const extension = String.fromCharCode(...raw.subarray(8, 11)).replace(/ +$/, '');
  return String.fromCharCode(...base).replace(/ +$/, '') + (extension ? '.' + extension : '');
}

const matchesLongName = (raw, long, wanted) => {
  if (!long || long.remaining) return false;
  let checksum = 0;
  for (const b of raw.subarray(0, 11)) checksum = (((checksum & 1) << 7) + (checksum >>> 1) + b) & 255;
  if (checksum !== long.checksum) return false;
  const nul = long.units.indexOf(0);
  const name = String.fromCharCode(...(nul < 0 ? long.units : long.units.slice(0, nul)));
  return fold(name) === wanted;
};

export function findFatDirectoryEntry(volume, first, capacity, name, directory, readSector, next) {
  const wanted = fold(name.replace(/ +$/, ''));
  if (!capacity || !wanted || /[\u0000-\u001f"*\/:<>?\\|]/.test(wanted)) return null;
  if ((!first && capacity > volume.entries >>> 4) || (first && !validCluster(volume, first))) return null;
  if (capacity > volume.clusters * volume.spc) return null;
  let cluster = first,
    previous = first,
    long = null;
  const seen = new Set([first]);
  for (let index = 0; index < capacity; index++) {
    const within = index % volume.spc;
    if (first && index >= volume.spc) {
      // The ROM resolves the sector's FAT link after the shared DMA buffer
      // has been replaced with directory data, even within the same cluster.
      if (within === 0) previous = cluster;
      const resolved = next(previous);
      if (!validCluster(volume, resolved)) return null;
      if (within === 0) {
        if (seen.has(resolved)) return null;
        seen.add(resolved);
      } else if (resolved !== cluster) return null;
      cluster = resolved;
    }
    const bytes = readSector(first ? volume.data + (cluster - 2) * volume.spc + within : volume.root + index);
    if (!bytes) return null;
    // Stock lookup scans the allocated directory capacity, including sectors
    // beyond a slot with 0x00. Do not let a pending LFN cross an unused slot.
    for (let off = 0; off < bytes.length; off += 32) {
      const raw = bytes.subarray(off, off + 32),
        firstByte = raw[0],
        attr = raw[11];
      if (firstByte === 0 || firstByte === 0xe5) {
        long = null;
        continue;
      }
      if (attr === 0x0f) {
        const ordinal = firstByte & 0x1f;
        if (firstByte & 0x40) long = ordinal >= 1 && ordinal <= 20 ? { remaining: ordinal, checksum: raw[13], units: [] } : null;
        if (!long || ordinal !== long.remaining || raw[13] !== long.checksum || raw[12] !== 0 || u16(raw, 26) !== 0) {
          long = null;
          continue;
        }
        for (let i = 0; i < 13; i++) long.units[(ordinal - 1) * 13 + i] = u16(raw, longNamePositions[i]);
        long.remaining--;
        continue;
      }
      if (!(attr & 8) && Boolean(attr & 16) === directory && firstByte !== 0x2e && (fold(shortName(raw)) === wanted || matchesLongName(raw, long, wanted)))
        return { cluster: u16(raw, 26), slot: index * 16 + off / 32, raw };
      long = null;
    }
  }
  return null;
}

// Directory iteration keeps the guest's byte cursor across calls; parse LFN
// from the real 32-byte slot run even when it spans sectors and clusters.
export function nextFatDirectoryEntry(volume, first, capacity, cursor, readSector, next) {
  if (!Number.isInteger(cursor) || cursor < 0 || cursor % 32 || capacity * 512 <= cursor) return null;
  let pending = [];
  for (let index = cursor >>> 9; index < capacity; index++) {
    const lba = fatDirectoryLba(volume, first, index, next);
    const bytes = lba === null ? null : readSector(lba);
    if (!bytes) return null;
    for (let off = index === cursor >>> 9 ? cursor & 511 : 0; off < bytes.length; off += 32) {
      const raw = bytes.subarray(off, off + 32),
        attr = raw[11];
      if (!raw[0] || raw[0] === 0xe5) {
        pending = [];
        continue;
      }
      if (attr === 0x0f) {
        if (raw[0] & 0x40) pending = [];
        if (pending.length < 20) pending.push(raw);
        continue;
      }
      if (attr & 8) {
        pending = [];
        continue;
      }
      const ordinals = pending.map((part) => part[0]);
      let longName = '';
      if (ordinals.length && ordinals.every((value, i) => value === ((ordinals.length - i) | (i ? 0 : 0x40)))) {
        let checksum = 0;
        for (const b of raw.subarray(0, 11)) checksum = (((checksum & 1) << 7) + (checksum >>> 1) + b) & 255;
        if (pending.every((part) => part[12] === 0 && part[13] === checksum && u16(part, 26) === 0)) {
          const units = pending.reverse().flatMap((part) => longNamePositions.map((pos) => u16(part, pos)));
          const nul = units.indexOf(0);
          longName = String.fromCharCode(...(nul === -1 ? units : units.slice(0, nul)));
        }
      }
      return { raw, name: longName || shortName(raw), byte: index * 512 + off, lba };
    }
  }
  return null;
}
