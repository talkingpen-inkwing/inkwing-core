// Named, exact instruction encodings for the ISA lab's TypeScript source.
import { enc } from './encoder.ts';
import type { Reg } from './encoder.ts';

export const [X0, X1, R0, R1, Y0, Y1, MR0, MR1] = [0, 1, 2, 3, 4, 5, 6, 7] as const;
export const [IX0, IX1, IY0, IY1] = ['IX0', 'IX1', 'IY0', 'IY1'] as const;
export const [M0, M1, M2] = [0, 1, 2] as const;
export const operands = { X0, X1, R0, R1, Y0, Y1, MR0, MR1, IX0, IX1, IY0, IY1, M0, M1, M2 };
type Index = typeof IX0 | typeof IX1 | typeof IY0 | typeof IY1;
type Modifier = typeof M0 | typeof M1 | typeof M2;
type WordOp = number | readonly number[];

function range(n: number, min: number, max: number, name: string): number {
  if (!Number.isInteger(n) || n < min || n > max) throw Error(`${name} must be in ${min}..${max}`);
  return n;
}
const register = (r: Reg) => range(r, 0, 7, 'register');
const immediate = (base: number, dst: Reg, byte: number) =>
  base | range(dst, 0, 5, 'immediate register') << 8 | range(byte, 0, 255, 'immediate byte');
const yOperand = (src: Reg) => range([Y0, Y1, R0, R1].indexOf(src as 2 | 3 | 4 | 5), 0, 3, 'Y operand');
const shortAlu = (op: number, dst: Reg, src: Reg) => 0xe800 | register(dst) << 8 | register(src) << 5 | op << 2;
const bit = (op: number, dst: Reg, src: Reg, index: number) => {
  const b = range(index, 0, 15, 'bit index');
  return 0xc884 | (b & 12) << 7 | (range(dst, 2, 3, 'bit destination') - 2) << 8 |
    (b & 3) << 5 | op << 3 | yOperand(src);
};
const direct = (base: number, r: Reg, addr: number) =>
  base | register(r) << 8 | (range(addr, 0xd00, 0xd07, 'direct DM address') - 0xd00);
const indirect = (base: number, r: Reg, index: Index, modifier: Modifier) =>
  base | register(r) << 8 | range(modifier, 0, 2, 'modifier') << 4 |
    range([IX0, IX1, IY0, IY1].indexOf(index), 0, 3, 'index register') << 2;

export const intrinsics = {
  mov: enc.mov,
  movi: (dst: Reg, byte: number) => immediate(0xd800, dst, byte),
  movh: (dst: Reg, byte: number) => immediate(0xc000, dst, byte),
  movl: (dst: Reg, byte: number) => immediate(0xd000, dst, byte),
  inc: (dst: Reg, src: Reg) => shortAlu(0, dst, src),
  dec: (dst: Reg, src: Reg) => shortAlu(1, dst, src),
  add: (dst: Reg, x: Reg, y: Reg) => enc.alu('add', dst, x, y),
  adc: (dst: Reg, x: Reg, y: Reg) => enc.alu('adc', dst, x, y),
  sub: (dst: Reg, x: Reg, y: Reg) => enc.alu('sub', dst, x, y),
  sbc: (dst: Reg, x: Reg, y: Reg) => enc.alu('sbc', dst, x, y),
  rsub: (dst: Reg, x: Reg, y: Reg) => shortAlu(6, dst, x) | yOperand(y),
  rsbc: (dst: Reg, x: Reg, y: Reg) => shortAlu(7, dst, x) | yOperand(y),
  and: (dst: Reg, x: Reg, y: Reg) => enc.logic('and', dst, x, y),
  or: (dst: Reg, x: Reg, y: Reg) => enc.logic('or', dst, x, y),
  xor: (dst: Reg, x: Reg, y: Reg) => enc.logic('xor', dst, x, y),
  not: (dst: Reg, src: Reg) => enc.logic('not', dst, src, Y0),
  bclr: (dst: Reg, src: Reg, index: number) => bit(0, dst, src, index),
  bset: (dst: Reg, src: Reg, index: number) => bit(1, dst, src, index),
  btog: (dst: Reg, src: Reg, index: number) => bit(2, dst, src, index),
  btst: (dst: Reg, src: Reg, index: number) => bit(3, dst, src, index),
  sl: (dst: Reg, src: Reg, count: number) => enc.shift(dst, src, 'left', count),
  srl: (dst: Reg, src: Reg, count: number) => enc.shift(dst, src, 'right', count),
  sra: (dst: Reg, src: Reg, count: number) => enc.shift(dst, src, 'right', count) ^ 8,
  load: (dst: Reg, addr: number) => direct(0xb800, dst, addr),
  store: (addr: number, src: Reg) => direct(0xa800, src, addr),
  loadIndexed: (dst: Reg, index: Index, modifier: Modifier) => indirect(0xe040, dst, index, modifier),
  storeIndexed: (index: Index, modifier: Modifier, src: Reg) => indirect(0xe000, src, index, modifier),
  callff: (addr: number) => enc.far('call', range(addr, 0, 0xffff, 'PRAM word address')),
  retff: () => enc.retff,
  do0: (count: number) => 0xfc00 | range(count, 0, 7, 'Do0 count field'),
  do1: (count: number) => 0xfc40 | range(count, 0, 7, 'Do1 count field'),
  loop0: () => 0xfffc,
  loop1: () => 0xfffe,
  nop: () => enc.nop,
  macSet: (y: typeof Y0 | typeof Y1) => 0xf000 | (range(y, Y0, Y1, 'MAC Y register') - Y0),
  macAdd: () => 0xf100,
  macSub: () => 0xf200,
  macSetDouble: () => 0xf400,
  macAddDouble: () => 0xf500,
  macSubDouble: () => 0xf600,
  emacSetFetch: () => 0xf080,
  emacAddDoubleFetch: () => 0xf580,
};
export const {
  mov, movi, movh, movl, inc, dec, add, adc, sub, sbc, rsub, rsbc, and, or, xor, not, bclr, bset, btog, btst, sl, srl, sra,
  load, store, loadIndexed, storeIndexed, callff, retff, do0, do1, loop0, loop1, nop, macSet, macAdd, macSub,
  macSetDouble, macAddDouble, macSubDouble, emacSetFetch, emacAddDoubleFetch,
} = intrinsics;

export function s9ke(...instructions: WordOp[]): number[] {
  return instructions.flatMap(op => typeof op === 'number' ? [op] : op);
}
