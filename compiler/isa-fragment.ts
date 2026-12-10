// Stackless C1 fragment lowering for the v62 lab's fixed PRAM slot.
// This is a host compiler, not a replacement for the guest's upload validator.
import { Assembler, enc } from './encoder.ts';
import type { Alu, Logic, Reg } from './encoder.ts';
import { check, CompileError, parse } from './frontend.ts';
import type { Expr, Loc } from './frontend.ts';
import { intrinsics, operands, s9ke } from './isa-intrinsics.ts';

const baseWord = 0x7e80;
const maxWords = 32;
const regs = ['X0', 'X1', 'R0', 'R1', 'Y0', 'Y1', 'MR0', 'MR1'] as const;
const indexes = ['IX0', 'IX1', 'IY0', 'IY1'];
const inputs: Reg[] = [0, 1, 4, 5];
const xLogic: Reg[] = [0, 1, 2, 3];
const yOperands: Reg[] = [4, 5, 2, 3];
const shiftDest: Reg[] = [2, 3];
const immediates: Reg[] = [0, 1, 2, 3, 4, 5];
const work: Reg[] = [2, 3, 0, 1, 4, 5, 6, 7];
const locals: Reg[] = [6, 7, 4, 5, 0, 1, 3, 2];
const mac = [0xf000, 0xf100, 0xf200, 0xf400, 0xf500, 0xf600];
const macE = [0xf000, 0xf001, 0xf100, 0xf200, 0xf080, 0xf580];
const lifecycle = [
  [0xfc02, 0xfc01, 0xea40, 0xfffc],
  [0xfd00, 0x7e86, 0xfc01, 0xea40, 0xfffc, 0xff42, 0xfc02, 0xea40, 0xff42, 0xfffc],
];
const bitOps = ['BCLR', 'BSET', 'BTOG', 'BTST'];
const aluOps = ['INC', 'DEC', 'ADD', 'ADC', 'SUB', 'SBC', 'RSUB', 'RSBC'];
const hex = (n: number) => '0x' + n.toString(16).padStart(4, '0');

export const isaFragmentSamples = {
  asm: { language: 'asm', source: 'ADD R0, X0, X1', profile: 0, seeds: { 0: 0x7fff, 1: 1 } },
  ts: { language: 'ts', source: 'function main(a: u16, b: u16): u16 { return (a + b) ^ 0x0033; }',
    profile: 0, seeds: { 0: 0x7fff, 1: 1 } },
} as const;

function word(value: unknown): number {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffff) return value;
  if (typeof value === 'string') {
    const token = value.trim().replace(/^#/, '');
    if (/^(?:0x[\da-f]+|\d+)$/i.test(token)) return word(Number(token));
    if (/^[\da-f]*[a-f][\da-f]*$/i.test(token)) return word(Number('0x' + token));
  }
  throw new Error('expected a u16 word, got ' + JSON.stringify(value));
}

function rawWords(source: string): number[] {
  if (source.trimStart().startsWith('[')) {
    const values: unknown = JSON.parse(source);
    if (!Array.isArray(values)) throw new Error('expected an array of u16 words');
    return values.map(word);
  }
  return source.replace(/\/\/[^\n]*|;[^\n]*/g, '').trim().split(/[\s,]+/).filter(Boolean).map(word);
}

function reg(token: string): Reg {
  const n = regs.findIndex(r => r === token.toUpperCase());
  if (n < 0) throw new Error('expected a scalar register, got ' + token);
  return n as Reg;
}

const loadImmediate = (dst: Reg, value: number) => {
  const pair = enc.imm(dst, value);
  return value < 256 ? pair.slice(0, 1) : pair;
};
function shift(dst: Reg, src: Reg, kind: string, count: number): number {
  if (kind === 'SRA') return enc.shift(dst, src, 'right', count) ^ 8;
  return enc.shift(dst, src, kind === 'SL' || kind === 'SHL' ? 'left' : 'right', count);
}

function memory(operand: string, r: Reg, reading: boolean): number {
  const match = /^\[\s*(\w+)\s*(?:,\s*M([0-2])\s*)?\]$/i.exec(operand);
  if (!match) throw new Error('expected [0x0d00..0x0d07] or [IX0, M0..M2]');
  const idx = indexes.indexOf(match[1].toUpperCase());
  if (idx >= 0) return 0xe000 | r << 8 | Number(match[2] ?? 0) << 4 | idx << 2 | (reading ? 0x40 : 0);
  const address = word(match[1]);
  if (match[2] || address < 0xd00 || address > 0xd07) throw new Error('direct DM address must be 0x0d00..0x0d07');
  return (reading ? 0xb800 : 0xa800) | r << 8 | (address - 0xd00);
}

function assemble(source: string): number[] {
  const a = new Assembler();
  source.split(/\r?\n/).forEach((line, i) => {
    try {
      let text = line.split(/;|\/\//, 1)[0].trim();
      const label = /^([A-Za-z_]\w*):/.exec(text);
      if (label) { a.label(label[1].toUpperCase()); text = text.slice(label[0].length).trim(); }
      if (!text) return;
      const [, mnemonic, tail] = /^(\S+)(?:\s+(.+))?$/.exec(text)!;
      const op = mnemonic.toUpperCase();
      const args = tail?.split(/,(?![^\[\]]*\])/).map(s => s.trim()) ?? [];
      const arity = (n: number) => {
        if (args.length !== n || args.some(s => !s)) throw new Error(op + ' expects ' + n + ' operands');
      };
      if (op === '.WORD') {
        const values = rawWords(tail ?? '');
        if (!values.length) throw new Error('.word expects at least one word');
        a.emit(...values);
      } else if (op === 'MOV' || op === 'MOVH' || op === 'MOVL') {
        arity(2);
        const dst = reg(args[0]);
        if (op === 'MOV' && regs.some(r => r === args[1].toUpperCase())) a.emit(enc.mov(dst, reg(args[1])));
        else if (op === 'MOV') a.emit(...loadImmediate(dst, word(args[1])));
        else {
          const byte = word(args[1]);
          if (byte > 255 || dst > 5) throw new Error(op + ' requires a byte and X0..Y1 destination');
          a.emit((op === 'MOVH' ? 0xc000 : 0xd000) | dst << 8 | byte);
        }
      } else if (['ADD', 'ADC', 'SUB', 'SBC', 'AND', 'OR', 'XOR'].includes(op)) {
        arity(3);
        const dst = reg(args[0]), x = reg(args[1]);
        let y = reg(args[2]);
        if (!yOperands.includes(y)) {
          if (dst === x || !yOperands.includes(dst)) throw new Error(op + ': move the right operand to Y0, Y1, R0 or R1 first');
          a.emit(enc.mov(dst, y));
          y = dst;
        }
        if (['AND', 'OR', 'XOR'].includes(op)) a.emit(enc.logic(op.toLowerCase() as Logic, dst, x, y));
        else a.emit(enc.alu(op.toLowerCase() as Alu, dst, x, y));
      } else if (op === 'NOT') {
        arity(2); a.emit(enc.logic('not', reg(args[0]), reg(args[1]), 4));
      } else if (op === 'INC' || op === 'DEC') {
        arity(1); const r = reg(args[0]); a.emit(0xe800 | r << 8 | r << 5 | (op === 'DEC' ? 4 : 0));
      } else if (['SL', 'SRA', 'SRL', 'SHL', 'SHR'].includes(op)) {
        arity(3); a.emit(shift(reg(args[0]), reg(args[1]), op, word(args[2])));
      } else if (bitOps.includes(op)) {
        arity(3);
        const dst = reg(args[0]), src = yOperands.indexOf(reg(args[1])), bit = word(args[2]);
        if (!shiftDest.includes(dst) || src < 0 || bit > 15) throw new Error(op + ' requires R0/R1, a Y operand and bit 0..15');
        a.emit(0xc884 | (bit & 12) << 7 | (dst - 2) << 8 | (bit & 3) << 5 | bitOps.indexOf(op) << 3 | src);
      } else if (op === 'LD' || op === 'ST') {
        arity(2); a.emit(op === 'LD' ? memory(args[1], reg(args[0]), true) : memory(args[0], reg(args[1]), false));
      } else if (op === 'CALLFF') {
        arity(1);
        if (/^[A-Za-z_]\w*$/.test(args[0])) a.transfer('call24', args[0].toUpperCase());
        else a.emit(...enc.far('call', word(args[0])));
      } else if (op === 'DO0' || op === 'DO1') {
        arity(1);
        const count = word(args[0]);
        if (count > 7) throw new Error('Do count field must be 0..7');
        a.emit((op === 'DO0' ? 0xfc00 : 0xfc40) + count);
      } else if (['RETFF', 'NOP', 'LOOP0', 'LOOP1'].includes(op)) {
        arity(0); a.emit({ RETFF: enc.retff, NOP: enc.nop, LOOP0: 0xfffc, LOOP1: 0xfffe }[op]!);
      } else {
        throw new Error('unsupported instruction ' + op);
      }
    } catch (error) {
      throw new Error('assembly line ' + (i + 1) + ': ' + (error as Error).message);
    }
  });
  return a.link(baseWord).words;
}

type InputRegister = { name: string; register: typeof regs[number]; seedIndex: Reg };
type Value = { reg: Reg; temporary: boolean };

function lowerExactTs(source: string): number[] | null {
  const text = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ' ').trim();
  if (!/^s9ke\s*\(/.test(text)) return null;
  const program = parse('function main(): u16 { return ' + text.replace(/;$/, '') + '; }', 'fragment.ts');
  const body = program.functions[0]?.body;
  const stmt = body?.kind === 'block' && body.body.length === 1 ? body.body[0] : undefined;
  if (program.functions.length !== 1 || program.imports?.length || stmt?.kind !== 'return' ||
      stmt.expr.kind !== 'call' || stmt.expr.name !== 's9ke')
    throw Error('expected one s9ke(...) instruction expression');
  return s9ke(...stmt.expr.args.map(expr => {
    if (expr.kind !== 'call' || !Object.hasOwn(intrinsics, expr.name))
      throw Error('s9ke(...) accepts only named ISA instruction calls');
    const op = intrinsics[expr.name as keyof typeof intrinsics];
    if (expr.args.length !== op.length) throw Error(expr.name + ' expects ' + op.length + ' operands');
    const args = expr.args.map(arg => {
      if (arg.kind === 'variable' && Object.hasOwn(operands, arg.name)) return operands[arg.name as keyof typeof operands];
      if (arg.kind === 'literal' && typeof arg.value === 'bigint' && arg.value <= 65535n) return Number(arg.value);
      throw Error(expr.name + ' operands must be named registers/modifiers or u16 literals');
    });
    return Reflect.apply(op, undefined, args);
  }));
}

function lowerTs(source: string): { words: number[]; inputRegisters: InputRegister[] } {
  const file = 'fragment.ts';
  const first = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '').trimStart();
  const program = parse(/^(function|export|import)\b/.test(first) ? source :
    'function main(a: u16, b: u16): u16 { return (' + source.trim().replace(/;$/, '') + '\n); }', file);
  const fail = (at: Loc, reason: string): never => { throw new CompileError(file, at, reason); };
  if (program.imports?.length || program.functions.length !== 1)
    throw new Error('TS fragments require exactly one function and no imports');
  const fn = program.functions[0];
  if (fn.ret !== 'u16' || fn.params.length > inputs.length || fn.params.some(p => p.type !== 'u16'))
    fail(fn, 'expected up to four u16 parameters and a u16 result');
  // C1's whole-program checker expects a parameterless main. Supply a
  // checker-only entry for a register-ABI function; it emits no code.
  if (fn.name !== 'main' || fn.params.length) {
    if (fn.name === 'main') fn.name = '$fragment';
    program.functions.push(parse('function main(): u16 { return 0; }', file).functions[0]);
  }
  check(program);
  if (fn.calls.length) fail(fn, 'function calls are unavailable in TS fragments');
  if (fn.body.kind !== 'block') return fail(fn, 'expected function body');

  const bindings = new Map(fn.params.map((_, i) => [fn.bindings[i].id, inputs[i]]));
  const busy = new Set(bindings.values());
  const words: number[] = [];
  const emit = (...encoded: number[]) => {
    if (words.length + encoded.length > maxWords) fail(fn, 'fragment exceeds 32 machine words');
    words.push(...encoded);
  };
  const allocate = (at: Loc, candidates = work): Value => {
    const r = candidates.find(r => !busy.has(r));
    if (r === undefined) return fail(at, 'fragment ran out of registers; simplify the expression or use fewer locals');
    busy.add(r);
    return { reg: r, temporary: true };
  };
  const release = (v: Value) => { if (v.temporary) busy.delete(v.reg); };
  const move = (dst: Reg, src: Reg) => { if (dst !== src) emit(enc.mov(dst, src)); };
  const asRegister = (at: Loc, v: Value, candidates: Reg[]) => {
    if (candidates.includes(v.reg)) return v;
    const r = allocate(at, work.filter(r => candidates.includes(r)));
    move(r.reg, v.reg);
    release(v);
    return r;
  };
  const constant = (at: Loc, value: number) => {
    const r = allocate(at, work.filter(r => immediates.includes(r)));
    emit(...loadImmediate(r.reg, value));
    return r;
  };
  const binary = (at: Loc, op: string, x: Value, y: Value): Value => {
    const logic = op === '&' ? 'and' : op === '|' ? 'or' : op === '^' ? 'xor' : null;
    if (logic) x = asRegister(at, x, xLogic);
    y = asRegister(at, y, yOperands);
    const out = x.temporary ? x : y.temporary ? y : allocate(at);
    emit(logic ? enc.logic(logic, out.reg, x.reg, y.reg) : enc.alu(op === '+' ? 'add' : 'sub', out.reg, x.reg, y.reg));
    if (x !== out) release(x);
    if (y !== out) release(y);
    return out;
  };
  function expr(e: Expr): Value {
    if (e.type !== 'u16') return fail(e, 'only u16 expressions are supported in a fragment');
    if (e.kind === 'literal') return constant(e, Number(e.value));
    if (e.kind === 'variable') return { reg: bindings.get(e.binding!.id)!, temporary: false };
    if (e.kind === 'call') return fail(e, 'function calls are unavailable in TS fragments');
    if (e.kind === 'unary') {
      const v = expr(e.expr);
      if (e.op === '+') return v;
      if (e.op === '-') return binary(e, '-', constant(e, 0), v);
      if (e.op === '~') {
        const x = asRegister(e, v, xLogic);
        const out = x.temporary ? x : allocate(e);
        emit(enc.logic('not', out.reg, x.reg, 4));
        return out;
      }
      return fail(e, 'unsupported unary operator ' + e.op);
    }
    if (e.op === '<<' || e.op === '>>') {
      if (e.right.kind !== 'literal' || typeof e.right.value !== 'bigint' || e.right.value > 15n)
        return fail(e, 'shift count must be a literal in 0..15');
      const x = expr(e.left);
      const count = Number(e.right.value);
      if (!count) return x;
      const out = x.temporary && shiftDest.includes(x.reg) ? x : allocate(e, shiftDest);
      emit(shift(out.reg, x.reg, e.op === '<<' ? 'SL' : 'SRL', Math.min(count, 8)));
      if (count > 8) emit(shift(out.reg, out.reg, e.op === '<<' ? 'SL' : 'SRL', count - 8));
      if (out !== x) release(x);
      return out;
    }
    if (!['+', '-', '&', '|', '^'].includes(e.op)) return fail(e, 'unsupported operator ' + e.op);
    return binary(e, e.op, expr(e.left), expr(e.right));
  }

  for (const s of fn.body.body) {
    if (s.kind === 'declare') {
      if (s.scalar !== 'u16') fail(s, 'locals must use u16');
      const v = expr(s.init);
      const out = locals.some(r => !busy.has(r)) || !v.temporary ? allocate(s, locals) : v;
      if (out !== v) { move(out.reg, v.reg); release(v); }
      bindings.set(s.binding!.id, out.reg);
    } else if (s.kind === 'assign' || s.kind === 'return') {
      const v = expr(s.expr);
      move(s.kind === 'return' ? 2 : bindings.get(s.binding!.id)!, v.reg);
      release(v);
    } else {
      fail(s, 'only local declarations, assignments and a final return are supported');
    }
  }
  if (!words.length) emit(enc.nop);
  return { words, inputRegisters: fn.params.map((p, i) => ({ name: p.name, register: regs[inputs[i]], seedIndex: inputs[i] })) };
}

type ListingRow = { offset: number; word: number; text: string; description: string };
type Instruction = ListingRow & {
  profiles: number[];
  call?: number;
  loop?: 'open' | 'close';
  channel?: number;
  index?: number;
  modifier?: number;
  fetch?: boolean;
};

function decode(words: number[]): { code: Instruction[]; listing: ListingRow[] } {
  const code: Instruction[] = [], listing: ListingRow[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i], hi = w >>> 8, lo = w & 255, r = regs[hi & 7], x = regs[(lo >>> 5) & 3], y = regs[yOperands[lo & 3]];
    const ins: Instruction = { offset: i, word: w, text: '', description: '', profiles: [0, 1, 2, 3, 4] };
    if (w === 0xfd00) {
      if (i + 1 === words.length) throw new Error('CALLFF at word ' + i + ' is missing its target word');
      ins.call = words[i + 1] - baseWord;
      ins.text = 'CALLFF ' + hex(words[i + 1]); ins.profiles = [2];
      ins.description = 'Save the return address and call the helper.';
    } else if (w === enc.retff) {
      ins.text = 'RETFF'; ins.profiles = [2];
      ins.description = 'Return to the saved address.';
    } else if ((w & 0xffb8) === 0xfc00 || w === 0xfffc || w === 0xfffe) {
      ins.loop = hi === 0xfc ? 'open' : 'close';
      ins.channel = ins.loop === 'open' ? (lo >>> 6) & 1 : (w - 0xfffc) / 2;
      ins.text = ins.loop === 'open' ? 'DO' + ins.channel + ' ' + (lo & 7) : 'LOOP' + ins.channel;
      ins.description = ins.loop === 'open' ? 'Set the count field for loop ' + ins.channel + '.' :
        'Repeat loop ' + ins.channel + ' if iterations remain.';
      ins.profiles = [2];
    } else if (mac.includes(w) || macE.includes(w)) {
      ins.profiles = [...(mac.includes(w) ? [3] : []), ...(macE.includes(w) ? [4] : [])];
      ins.fetch = w === 0xf080 || w === 0xf580;
      ins.text = (ins.fetch ? 'EMAC ' : 'MAC ') + hex(w);
      const mode = hi & 7, product = mode & 4 ? 'twice the product' : 'the product';
      ins.description = ['Set MR to ', 'Add to MR: ', 'Subtract from MR: '][mode & 3] + product +
        (ins.fetch ? ', then fetch the next operands.' : '.');
    } else if ((w & 0xe000) === 0xa000 && (w & 0x08ff) >= 0x0800 && (w & 0x08ff) <= 0x0807) {
      const address = '[' + hex(0xd00 + lo) + ']';
      ins.text = w & 0x1000 ? 'LD ' + r + ', ' + address : 'ST ' + address + ', ' + r;
      ins.description = w & 0x1000 ? 'Load a data RAM word into ' + r + '.' : 'Store ' + r + ' in data RAM.';
      ins.profiles = [1];
    } else if ((w & 0xf883) === 0xe000 && (w & 0x0030) !== 0x0030) {
      ins.index = (lo >>> 2) & 3; ins.modifier = (lo >>> 4) & 3;
      const address = '[' + indexes[ins.index] + ', M' + ins.modifier + ']';
      ins.text = lo & 0x40 ? 'LD ' + r + ', ' + address : 'ST ' + address + ', ' + r;
      const access = lo & 0x40 ? 'Load a word via ' : 'Store a word via ';
      ins.description = access + indexes[ins.index] + (ins.modifier ? ', then apply M' + ins.modifier + '.' : ' without moving it.');
      ins.profiles = [1];
    } else if ((w & 0xf800) === 0xe800) {
      const op = (lo >>> 2) & 7, left = regs[lo >>> 5];
      ins.text = aluOps[op] + ' ' + r + ', ' + left + (op < 2 ? '' : ', ' + y);
      const result = [
        left + ' + 1', left + ' − 1', left + ' + ' + y, left + ' + ' + y + ' + carry',
        left + ' − ' + y, left + ' − ' + y + ' − borrow', y + ' − ' + left, y + ' − ' + left + ' − borrow',
      ][op];
      ins.description = r + ' ← ' + result + (op === 5 || op === 7 ? ' (borrow = 1 − carry).' : '.');
    } else if ((w & 0xe000) === 0xc000 && (w & 0x1800) !== 0x0800 && (hi & 7) < 6) {
      const mode = (hi >>> 3) & 3;
      ins.text = ['MOVH', '', 'MOVL', 'MOV'][mode] + ' ' + r + ', ' + hex(lo);
      ins.description = mode === 0 ? 'Set the high byte; preserve the low byte.' :
        mode === 2 ? 'Set the low byte; preserve the high byte.' : 'Load the immediate and clear the high byte.';
    } else if ((w & 0xf800) === 0xc800 && (lo & 0x80)) {
      const op = (lo >>> 3) & 3;
      if (lo & 4) {
        const dst = regs[2 + (hi & 1)], bit = ((hi & 6) << 1) | ((lo >>> 5) & 3);
        ins.text = bitOps[op] + ' ' + dst + ', ' + y + ', ' + bit;
        ins.description = op === 3 ? dst + ' ← ' + y + ' masked to bit ' + bit + '.' :
          dst + ' ← ' + y + ' with bit ' + bit + [' cleared.', ' set.', ' toggled.'][op];
      } else {
        const name = ['AND', 'OR', 'XOR', 'NOT'][op];
        ins.text = name + ' ' + r + ', ' + x + (op === 3 ? '' : ', ' + y);
        ins.description = op === 3 ? 'Invert all bits of ' + x + ' into ' + r + '.' :
          'Bitwise ' + name + ' of ' + x + ' and ' + y + ' into ' + r + '.';
      }
    } else if (hi === 0xf8 && !(lo & 3)) {
      const dst = regs[(lo >>> 2) & 7], src = regs[lo >>> 5];
      ins.text = 'MOV ' + dst + ', ' + src;
      ins.description = 'Copy ' + src + ' into ' + dst + '.';
    } else if ((w & 0xfe00) === 0xfa00 && (lo & 0x18)) {
      const kind = (lo >>> 3) & 3, count = (lo & 7) + 1;
      ins.text = ['', 'SL', 'SRA', 'SRL'][kind] + ' ' + regs[2 + (hi & 1)] + ', ' + regs[lo >>> 5] + ', ' + count;
      ins.description = 'Shift ' + (kind === 1 ? 'left' : 'right') + ' by ' + count + '; ' +
        (kind === 2 ? 'extend the sign bit.' : 'fill with zeros.');
    } else if (w === enc.nop) {
      ins.text = 'NOP';
      ins.description = 'Advance without changing registers or flags.';
    } else {
      throw new Error('word ' + i + ' (' + hex(w) + ') is outside the fragment allowlist');
    }
    code.push(ins);
    listing.push({ offset: ins.offset, word: w, text: ins.text, description: ins.description });
    if (ins.call !== undefined) listing.push({ offset: ++i, word: words[i], text: hex(words[i]), description: 'CALLFF target word; this is an address, not an instruction.' });
  }
  return { code, listing };
}

function validate(code: Instruction[], words: number[], requested?: number): number {
  if (requested === 5) {
    if (!lifecycle.some(shape => shape.length === words.length && shape.every((w, i) => w === words[i])))
      throw new Error('profile 5 accepts only the reviewed lifecycle shapes');
    return 5;
  }
  const profile = requested ?? [0, 1, 2, 3, 4].find(p => code.every(i => i.profiles.includes(p)));
  if (profile === undefined) throw new Error('instruction families do not share an allowed profile');
  const bad = code.find(i => !i.profiles.includes(profile));
  if (bad) throw new Error(bad.text + ' at word ' + bad.offset + ' is not allowed in profile ' + profile);
  const slots: number[] = [];
  let callee: number | undefined, callInsideLoop = false, fetches = 0;
  // Bound both the VM and observed silicon interpretations of modifier 2.
  const pointers = [[0, 0, 0, 0], [0, 0, 0, 0]];
  for (const i of code) {
    if (i.index !== undefined) {
      for (const [j, row] of pointers.entries()) {
        const next = row[i.index] + [0, 1, j ? 1 : -1][i.modifier!];
        if (next < 0 || next > 7) throw new Error('indirect address can leave the reserved DM window at word ' + i.offset);
        row[i.index] = next;
      }
    }
    if (i.fetch && ++fetches > 4) throw new Error('linear EMAC would leave the reserved fetch window');
    if (i.call !== undefined) {
      if (callee !== undefined || i.call <= i.offset + 2 || i.call >= words.length ||
          !code.some(j => j.offset === i.call! - 1 && j.word === enc.retff) ||
          !code.some(j => j.offset === i.call))
        throw new Error('CALLFF must be the only call and target a forward instruction immediately after RETFF in the fragment');
      callee = i.call; callInsideLoop = slots.length > 0;
    }
    if (i.word === enc.retff && slots.length) throw new Error('RETFF would abandon an active loop slot');
    if (i.loop === 'open') {
      if (slots.includes(i.channel!) || (callInsideLoop && i.offset >= callee!))
        throw new Error('cannot open an active loop channel or start a loop in a helper called from a loop');
      slots.push(i.channel!);
    }
    if (i.loop === 'close' && slots.pop() !== i.channel) throw new Error('unmatched ' + i.text);
  }
  if (slots.length) throw new Error('unclosed Do/Loop pair');
  return profile;
}

export function compileIsaFragment(request: unknown) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw new Error('expected a JSON request object');
  const { language, source, profile: requested } = request as Record<string, unknown>;
  if (language !== 'asm' && language !== 'ts' && language !== 'words') throw new Error('language must be asm, ts or words');
  if (typeof source !== 'string' || !source.trim() || source.length > 16384)
    throw new Error('source must be a nonempty string of at most 16384 characters');
  if (requested !== undefined && (typeof requested !== 'number' || !Number.isInteger(requested) || requested < 0 || requested > 5))
    throw new Error('profile must be an integer in 0..5');
  const exact = language === 'ts' ? lowerExactTs(source) : null;
  const scalar = language === 'ts' && exact === null;
  if (scalar && requested !== undefined && requested !== 0) throw new Error('TS expressions use scalar profile 0');
  const ts = scalar ? lowerTs(source) : null;
  const words = exact ?? ts?.words ?? (language === 'asm' ? assemble(source) : rawWords(source));
  if (words.length < 1 || words.length > maxWords) throw new Error('fragment must contain 1..32 machine words');
  const { code, listing } = decode(words);
  const profile = validate(code, words, requested);
  return { words, profile, listing, baseWord, inputRegisters: ts?.inputRegisters ?? [],
    outputRegister: 'R0', outputIndex: 2, requiresExplicitRun: profile === 5 };
}
