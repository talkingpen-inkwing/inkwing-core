// 层2：固定 ROM 的唯一服务地址目录。这里没有 GPIO、业务名称或自动源码绑定。
// 地址均为程序 word；证据不完整的 ABI 继续实验性，不因收录就成为稳定 API。
import { sn95303Rom } from './profile.ts';
export const romServiceProfile = {
  schema: 'sn95303.rom-services.v1',
  id: sn95303Rom.id,
  romSha256: [sn95303Rom.low.sha256, sn95303Rom.high.sha256],
  stableAutomaticBindings: false,
  completeClobbers: null,
  completeMemoryFootprint: null,
  staticStackWords: null
} as const;
const service = (
  entry: number,
  argumentWords: number | null,
  category: string,
  rawResult: string
) => ({ entry, argumentWords, category, rawResult });
export const romServices = {
  'sd.volumeReset': service(0x28b4a5, 1, 'block', 'unspecified-register-residue'),
  'sd.cacheReset': service(0x28ae84, 1, 'block', 'unspecified-register-residue'),
  'sd.cardInit': service(0x28bd84, 1, 'block', '0 success; 5 absent in observed SDSC profile'),
  'sd.mount': service(0x28bc38, 1, 'file', 'per-entry-raw-u16'),
  'sd.readSector': service(0x289919, 4, 'block', '0 success; nonzero failure'),
  'sd.writeSector': service(0x28a9f0, 4, 'block', '0 success; nonzero failure'),
  'audio.start': service(0x287f4f, 5, 'audio', '0 accepted; library state at WRAM 07a1'),
  'audio.process': service(0x287633, 0, 'codec', 'no native PCM certification'),
  'audio.status': service(0x28beb2, 0, 'leaf', 'WRAM 07a1'),
  'audio.pause': service(0x28b873, 1, 'audio', 'unspecified; read status separately'),
  'audio.stop': service(0x28acc0, 0, 'audio', 'unspecified; read status separately'),
  'audio.dacIsr': service(0x286560, null, 'irq', 'interrupt service'),
  'audio.setAttenuation': service(0x28bcdb, 1, 'audio', 'unspecified; DAC register effects'),
  'file.read512': service(0x28aa63, 2, 'file', '1 accepted including partial block; 0 EOF/failure'),
  'file.write512': service(0x28aa9c, 2, 'file', '1 accepted; 0 failure in observed root profile'),
  'file.close': service(0x28b60e, 1, 'file', '1 accepted in observed root profile'),
  'file.error': service(0x28b837, 1, 'file', 'per-entry-raw-u16'),
  'file.buildSeekTable': service(0x283ce9, 6, 'file', '0 success; nonzero failure'),
  'file.seek': service(0x287a77, 4, 'file', 'per-entry-raw-u16'),
  'recording.start': service(0x287359, 4, 'recording', '0 accepted in observed profile [300,1,22050,private FS_FILE]'),
  'recording.encoder': service(0x287b48, 0, 'recording', 'per-entry-raw-u16'),
  'recording.drain': service(0x286c22, 0, 'recording', 'per-entry-raw-u16'),
  'recording.stop': service(0x28bbec, 0, 'recording', 'per-entry-raw-u16'),
  'recording.adcIsr': service(0x286513, 0, 'irq', 'observed eight FIFO reads; RETI; private recording profile'),
  'wav.start': service(0x285091, 3, 'wav', 'per-entry-raw-u16'),
  'wav.status': service(0x28beae, 0, 'leaf', 'WRAM 3b31'),
  'wav.stop': service(0x28b6dd, 0, 'wav', 'unspecified; read status separately'),
  'wav.outputMode': service(0x28b7bf, 1, 'callback', 'observed output init helper; meaning incomplete'),
  'wav.outputInit': service(0x287ce8, 2, 'callback', 'observed output init helper; meaning incomplete'),
  'wav.outputStop': service(0x28b260, 0, 'callback', 'observed output stop helper; meaning incomplete'),
  'optical.read64': service(0x6d4, 0, 'optical', 'four received words; raw R0 unknown'),
  'optical.send8': service(0x6a8, 0, 'optical', 'transmit byte at WRAM 023f'),
  'time.delay': service(0x28b6bc, 1, 'time', 'observed delay argument; physical timing unknown'),
  'time.peerWait': service(0x28b740, 1, 'time', 'observed peer delay; physical timing unknown')
} as const;
export type RomServiceId = keyof typeof romServices;

export const albituzkaAliases = {
  'sd.readSector': { name: 'read_sector(wDevice,dwSector,pData)', evidence: 'same-address-and-independent-semantic-name' },
  'file.read512': { name: 'FS_FReadSector(pData,pFile)', evidence: 'same-address-and-independent-semantic-name' },
  'file.write512': { name: 'FS_FWriteSector(pData,pFile)', evidence: 'same-address-and-independent-semantic-name' },
  'audio.status': { name: 'MP3_GetStatus()', evidence: 'same-address-and-independent-semantic-name' },
  'audio.pause': { name: 'MP3_Pause_OnOff(pauseOn)', evidence: 'same-address-and-independent-semantic-name' },
  'audio.setAttenuation': { name: 'SD_DAC_Volume_Control_stk(wVolume)', evidence: 'same-address-and-independent-semantic-name' },
  'recording.adcIsr': { name: 'SD_AD_ISR', evidence: 'same-address-and-independent-semantic-name' },
  'audio.dacIsr': { name: 'SD_DA_ISR', evidence: 'same-address-and-independent-semantic-name' },
  'wav.status': { name: 'IMAADPCM_GetStatus()', evidence: 'same-address-and-independent-semantic-name' },
  'time.delay': { name: 'delay_ms(milliseconds)', evidence: 'same-address-and-independent-semantic-name' },
  'time.peerWait': {
    name: 'nonabi_wait_multiples_of_1.4us(wCnt)_void',
    evidence: 'same-address-and-independent-semantic-name'
  }
} as const satisfies Partial<Record<RomServiceId, { name: string; evidence: string }>>;
export const romServiceByEntry = new Map<number, { id: RomServiceId } & (typeof romServices)[RomServiceId]>(
  (Object.entries(romServices) as [RomServiceId, (typeof romServices)[RomServiceId]][]).map(([id, s]) => [s.entry, { id, ...s }])
);
export const isRomWord = (word: number) => (word >= 0 && word < 0x4000) || (word >= 0x280000 && word < 0x28c000);

// 审计实际产物中的远调用；跳过 far 指令的第二个 operand word，避免误判为指令。
// 不扫描原 ROM 内部互调，也不把返回地址当 API。
export function inspectRomCalls(words: readonly number[], baseWord: number) {
  const calls: { callWord: number; entry: number; service: RomServiceId | null }[] = [];
  for (let i = 0; i < words.length; i++) {
    const op = words[i],
      hi = op >>> 8;
    if (hi !== 0xfd && hi !== 0xfe) continue;
    if (i + 1 >= words.length) throw Error('truncated far transfer in ROM ABI audit');
    const entry = ((op & 255) << 16) | words[++i];
    if (hi === 0xfd && isRomWord(entry)) calls.push({ callWord: baseWord + i - 1, entry, service: romServiceByEntry.get(entry)?.id ?? null });
  }
  return calls;
}
