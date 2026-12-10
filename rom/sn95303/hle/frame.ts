import { romServiceByEntry, type RomServiceId } from '../services.ts';

export const RETFF_OPCODE = 0xff42;
export const WRAM_END_WORD = 0x4000;

export interface S9HleCore {
  s9_get(register: number): number;
  s9_set(register: number, value: number): void;
  s9_read(space: number, address: number): number;
}

export class RomHleUnsupportedError extends Error {
  readonly code = 'ROM_HLE_UNSUPPORTED';
  readonly entryWord: number;
  readonly service: RomServiceId | null;

  constructor(entry: number, service: RomServiceId | null, reason: string) {
    super(`SN95303 HLE unsupported at program word 0x${entry.toString(16)} (${service ?? 'unknown ROM entry'}): ${reason}`);
    this.name = 'RomHleUnsupportedError';
    this.entryWord = entry;
    this.service = service;
  }
}

export function romServiceSpec(entry: number) {
  return romServiceByEntry.get(entry) ?? null;
}

export function readRomCallArguments(core: S9HleCore, count: number | null): number[] {
  if (count === null) return [];
  if (!Number.isInteger(count) || count < 0) throw new Error('ROM ABI argument count must be a nonnegative integer');

  const stackPointer = core.s9_read(2, 0x18);
  if (stackPointer < count + 2 || stackPointer > WRAM_END_WORD) {
    throw new Error('ROM HLE far-call arguments exceed physical WRAM');
  }

  return Array.from({ length: count }, (_, index) => core.s9_read(1, stackPointer - count - 2 + index));
}

export function writeRomRawU16Result(core: S9HleCore, value: number): void {
  core.s9_set(18, value & 0xffff);
}

export function romReturnOpcode(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) ? value : RETFF_OPCODE;
}
