// CPU addresses are WORD addresses; file serialization is explicitly LE bytes.
export type Reg = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type Condition = 'z' | 'nz' | 'c' | 'nc';
export type Alu = 'add' | 'adc' | 'sub' | 'sbc';
export type Logic = 'and' | 'or' | 'xor' | 'not';
function range(n: number, lo: number, hi: number, what: string): number {
  if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`${what}: ${n} outside ${lo}..${hi}`);
  return n;
}
const reg = (r: number) => range(r, 0, 7, 'register');
const yfield = (r: number) => {
  const v = [4, 5, 2, 3].indexOf(r);
  if (v < 0) throw new Error(`arithmetic/logic Y operand must be Y0,Y1,R0,R1; got ${r}`);
  return v;
};
export const enc = {
  imm(r: number, value: number): number[] {
    range(r, 0, 5, 'immediate register'); range(value, 0, 65535, 'u16 immediate');
    return [0xd800 | (r << 8) | (value & 255), 0xc000 | (r << 8) | (value >>> 8)];
  },
  mov(dst: Reg, src: Reg): number { return 0xf800 | (reg(src) << 5) | (reg(dst) << 2); },
  alu(op: Alu, dst: Reg, x: Reg, y: Reg): number {
    const code = {add: 2, adc: 3, sub: 4, sbc: 5}[op];
    if (code === undefined) throw new Error(`unsupported arithmetic ${op}`);
    return 0xe800 | (reg(dst) << 8) | (reg(x) << 5) | (code << 2) | yfield(y);
  },
  logic(op: Logic, dst: Reg, x: Reg, y: Reg): number {
    range(x, 0, 3, 'logic X register');
    const code = {and: 0, or: 1, xor: 2, not: 3}[op];
    if (code === undefined) throw new Error(`unsupported logic ${op}`);
    return 0xc880 | (reg(dst) << 8) | (x << 5) | (code << 3) | yfield(y);
  },
  ioRead(dst: number, address: number): number {
    return 0xe480 | (range(dst, 0, 3, 'IO register') << 8) | range(address, 0, 127, 'IO address');
  },
  ioWrite(address: number, src: number): number {
    return 0xe080 | (range(src, 0, 3, 'IO register') << 8) | range(address, 0, 127, 'IO address');
  },
  load(dst: Reg): number { return 0xe040 | (reg(dst) << 8); }, // RAM[Ix0], M0=0
  loadProgram(dst: Reg): number { return 0xe041 | (reg(dst) << 8); }, // PROGRAM[Ix0], IO0x0e bank, M0=0
  store(src: Reg): number { return 0xe000 | (reg(src) << 8); },
  push(src: Reg): number { return 0xf802 | (reg(src) << 5); },
  pop(dst: Reg): number { return 0xf803 | (reg(dst) << 5); },
  pushIO(address: number): number { return 0xfc80 | range(address, 0, 63, 'push IO'); },
  popIO(address: number): number { return 0xfcc0 | range(address, 0, 63, 'pop IO'); },
  shift(dst: number, src: Reg, kind: 'left' | 'right', count: number): number {
    if (kind !== 'left' && kind !== 'right') throw new Error(`unsupported shift ${kind}`);
    return 0xfa00 | ((range(dst, 2, 3, 'shift destination') - 2) << 8) | (reg(src) << 5)
      | ((kind === 'left' ? 1 : 3) << 3) | (range(count, 1, 8, 'shift count') - 1);
  },
  jmp(pc: number, target: number): number {
    range(pc, 0, 0xffffff, 'program word PC'); range(target, 0, 0xffffff, 'program word target');
    return 0x8000 | (range(target - pc - 1, -2048, 2047, 'JMP word displacement') & 4095);
  },
  jcc(condition: Condition, pc: number, target: number): number {
    const code = {z: 0, nz: 1, c: 8, nc: 9}[condition];
    if (code === undefined) throw new Error(`unsupported condition ${condition}`);
    range(pc, 0, 0xffffff, 'program word PC'); range(target, 0, 0xffffff, 'program word target');
    return 0x9000 | (code << 8) | (range(target - pc - 1, -128, 127, 'Jcc word displacement') & 255);
  },
  far(kind: 'call' | 'jump', address: number): number[] {
    if (kind !== 'call' && kind !== 'jump') throw new Error(`unsupported far transfer ${kind}`);
    range(address, 0, 0xffffff, 'program word address');
    return [(kind === 'call' ? 0xfd00 : 0xfe00) | (address >>> 16), address & 65535];
  },
  retff: 0xff42,
  nop: 0xffff,
};
export function littleEndian(words: readonly number[]): Uint8Array {
  const bytes = new Uint8Array(words.length * 2), view = new DataView(bytes.buffer);
  words.forEach((w, i) => view.setUint16(i * 2, range(w, 0, 65535, 'instruction word'), true));
  return bytes;
}
export type Relocation = {offsetWords: number; kind: 'call24' | 'jump24' | 'rel12' | 'rel8'; symbol: string; condition?: Condition};
export class Assembler {
  words: number[] = [];
  symbols: Record<string, number> = Object.create(null);
  relocations: Relocation[] = [];
  serial = 0;
  fresh(): string { return `.L${this.serial++}`; }
  emit(...words: number[]): void { words.forEach(w => range(w, 0, 65535, 'instruction')); this.words.push(...words); }
  label(name: string): void {
    if (Object.hasOwn(this.symbols, name)) throw new Error(`duplicate symbol ${name}`);
    this.symbols[name] = this.words.length;
  }
  transfer(kind: 'call24' | 'jump24' | 'rel12' | 'rel8', symbol: string, condition?: Condition): void {
    if (!['call24', 'jump24', 'rel12', 'rel8'].includes(kind)) throw new Error(`unsupported relocation ${kind}`);
    this.relocations.push({offsetWords: this.words.length, kind, symbol, condition});
    this.emit(0); if (kind === 'call24' || kind === 'jump24') this.emit(0);
  }
  branch(condition: Condition, target: string): void {
    // Inverted short branch skips one absolute jump. No relaxation or silent truncation.
    const inverse: Record<Condition, Condition> = {z: 'nz', nz: 'z', c: 'nc', nc: 'c'};
    this.emit(enc.jcc(inverse[condition], 0, 3));
    this.transfer('jump24', target);
  }
  link(baseWord: number): {words: number[]; symbols: Record<string, number>} {
    range(baseWord, 0, 0xffffff, 'program base');
    range(baseWord + this.words.length - 1, 0, 0xffffff, 'program end');
    const words = [...this.words];
    const symbols = Object.fromEntries(Object.entries(this.symbols).map(([k, v]) => [k, baseWord + v]));
    for (const r of this.relocations) {
      if (!Object.hasOwn(symbols, r.symbol)) throw new Error(`undefined symbol ${r.symbol}`);
      const pc = baseWord + r.offsetWords, dst = symbols[r.symbol];
      const patched = r.kind === 'call24' || r.kind === 'jump24'
        ? enc.far(r.kind === 'call24' ? 'call' : 'jump', dst)
        : [r.kind === 'rel12' ? enc.jmp(pc, dst) : enc.jcc(r.condition!, pc, dst)];
      words.splice(r.offsetWords, patched.length, ...patched);
    }
    return {words, symbols};
  }
}
