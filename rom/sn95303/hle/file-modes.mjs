// Typed data contract in the fixed file-open ABI. Mode strings are semantic
// inputs, not executable ROM; no addresses here are served as program bytes.
export const FILE_MODE_NAMES = ['r', 'w', 'a', 'rb', 'wb', 'ab', 'r+', 'w+', 'a+', 'rb+', 'wb+', 'ab+'];
export const FILE_MODE_SELECTORS = [1, 10, 14, 17, 26, 30, 3, 11, 15, 19, 27, 31];
const MODE_TABLE = 0x28bf4c,
  MODE_NAME_START = 0x28bf92;
const namesByWord = new Map();
let cursor = MODE_NAME_START;
for (const name of FILE_MODE_NAMES.slice().reverse()) {
  namesByWord.set(cursor, name);
  cursor += name.length + 1;
}
const nameAddresses = [...namesByWord.keys()].reverse();

export function stockModePointer(address) {
  const offset = address - MODE_TABLE,
    index = Math.floor(offset / 3);
  if (offset < 0 || index >= FILE_MODE_NAMES.length) return undefined;
  if (offset % 3 === 0) return [nameAddresses[index] & 0xffff, 0x28];
  if (offset % 3 === 2) return [FILE_MODE_SELECTORS[index]];
}

export function stockModeName(low, high) {
  if (high === 0x28) return namesByWord.get(0x280000 + low);
}
