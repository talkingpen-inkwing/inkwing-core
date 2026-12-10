export const segmentTag = { byte: 0xc0, magic: [0x53, 0x39, 0x53, 0x45, 0x47, 0x30, 0x30, 0x31], payloadByte: 0x1000 } as const;
export const segmentLoadGroupWord = 0x1d8;
export const isSegmentImage = (b: Uint8Array) => b.length >= 0x1000 && segmentTag.magic.every((v, i) => b[segmentTag.byte + i] === v);
export function inspectSegmentModules(b: Uint8Array) {
  if (!isSegmentImage(b)) throw Error('segment tag missing');
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength),
    n = v.getUint16(0x108, true);
  if (n < 1 || n > 64) throw Error('segment count invalid');
  let endFileByte = 0x1000;
  const modules = [];
  const groups = new Set<number>();
  for (let i = 0; i < n; i++) {
    const at = 0x10a + i * 16,
      id = v.getUint16(at, true),
      words = v.getUint16(at + 2, true),
      src = v.getUint32(at + 4, true),
      dst = v.getUint32(at + 8, true),
      sum = v.getUint32(at + 12, true),
      group = id >>> 8;
    if (
      (id & 255) !== 1 ||
      groups.has(group) ||
      (i === 0 ? id !== 0x8001 || dst !== 0x4000 : group < 1 || group > 0x7d || dst < 0x6000) ||
      !words ||
      words > 8192 ||
      dst + words > (i === 0 ? 0x6000 : 0x8000) ||
      src !== 0x400000 + endFileByte / 2 ||
      endFileByte + words * 2 > b.length
    )
      throw Error('invalid segment bounds/group');
    groups.add(group);
    modules.push({ group, words, fileByte: endFileByte, destinationWord: dst, checksum: sum });
    endFileByte += words * 2;
  }
  return { modules, endFileByte };
}
export function segmentChecksumMatches(view: DataView, { fileByte, words, checksum }: ReturnType<typeof inspectSegmentModules>['modules'][number]) {
  let actual = 0;
  for (let i = 0; i < words; i++) actual = (actual + view.getUint16(fileByte + i * 2, true)) >>> 0;
  return actual === checksum;
}
export function inspectSegments(b: Uint8Array) {
  const { modules, endFileByte } = inspectSegmentModules(b), view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (const m of modules)
    if (!segmentChecksumMatches(view, m)) throw Error('segment checksum mismatch');
  return { endFileByte };
}
