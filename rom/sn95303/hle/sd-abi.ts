import { romServices } from '../services.ts';

// Entry names describe the observed original storage call sites. They are not
// a stable public C API and unchecked entries retain experimental status.
export const sdRomEntries = {
  volumeReset: romServices['sd.volumeReset'].entry,
  cacheReset: romServices['sd.cacheReset'].entry,
  flushCache: 0x289d20,
  scanFreeClusters: 0x284a34,
  pathMedia: 0x28913e,
  pathModeMatch: 0x28a4bc,
  pathFindCharacter: 0x28b1e5,
  pathLength: 0x28b4ca,
  pathCopyName: 0x289031,
  pathCopyBounded: 0x28a2bf,
  pathCompare: 0x28a0f1,
  pathShortName: 0x2834d6,
  openDirectory: 0x28800c,
  nextDirectory: 0x23bb,
  directoryExtension: 0x28983e,
  closeDirectory: 0x28b93d,
  findDirectory: 0x2882d0,
  directoryLba: 0x2886d1,
  directoryClusterAt: 0x286e4f,
  resolvePath: 0x2869e0,
  lookupFile: 0x287db7,
  openFile: 0x2868ae,
  closeFile: romServices['file.close'].entry,
  releaseFile: 0x288d74,
  deletePath: 0x287e85,
  cardInit: romServices['sd.cardInit'].entry,
  mount: romServices['sd.mount'].entry,
  readDirectorySector: 0x28b538,
  readDirectoryClusterSector: 0x28aad5,
  readSector: romServices['sd.readSector'].entry,
  writeSector: romServices['sd.writeSector'].entry,
  read512: romServices['file.read512'].entry,
  refreshFileCluster: 0x288a89,
  fileError: romServices['file.error'].entry,
  seek: romServices['file.seek'].entry,
  buildSeekTable: romServices['file.buildSeekTable'].entry,
  readStream: 0x2889ef,
  readStreamForMedia: 0x28a775,
  writeStream: 0x2884d5,
  stopStream: 0x28a22b
} as const;

export const sdRomArgumentWords = {
  volumeReset: 1,
  cacheReset: 1,
  flushCache: 1,
  scanFreeClusters: 1,
  pathMedia: 3,
  pathModeMatch: 4,
  pathFindCharacter: 3,
  pathLength: 2,
  pathCopyName: 4,
  pathCopyBounded: 4,
  pathCompare: 5,
  pathShortName: 3,
  openDirectory: 2,
  nextDirectory: 1,
  directoryExtension: 2,
  closeDirectory: 1,
  findDirectory: 8,
  directoryLba: 5,
  directoryClusterAt: 5,
  resolvePath: 5,
  lookupFile: 9,
  openFile: 4,
  closeFile: 1,
  releaseFile: 1,
  deletePath: 2,
  cardInit: 1,
  mount: 1,
  readDirectorySector: 4,
  readDirectoryClusterSector: 5,
  readSector: 4,
  writeSector: 4,
  read512: 2,
  refreshFileCluster: 2,
  fileError: 1,
  seek: 4,
  buildSeekTable: 6,
  readStream: 5,
  readStreamForMedia: 5,
  writeStream: 5,
  stopStream: 3
} as const satisfies Record<keyof typeof sdRomEntries, number>;

// `scanFreeClusters` keeps the prior one-word caller-frame width for
// compatibility; its implementation ignores the argument and its semantic ABI
// remains unreviewed upstream.

export const sdRomServiceByEntry = new Map<number, { name: keyof typeof sdRomEntries; words: number }>(
  (Object.keys(sdRomEntries) as (keyof typeof sdRomEntries)[]).map(name => [
    sdRomEntries[name],
    { name, words: sdRomArgumentWords[name] }
  ])
);
