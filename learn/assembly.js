// Read-only listing of the current S9KE VM instruction encodings. The USB
// fragment decoder keeps its own upload allowlist; this never authorizes a word.
const regs = ['X0', 'X1', 'R0', 'R1', 'Y0', 'Y1', 'MR0', 'MR1'];
const indexes = ['Ix0', 'Ix1', 'Iy0', 'Iy1'];
const alu = ['INC', 'DEC', 'ADD', 'ADC', 'SUB', 'SBC', 'RSUB', 'RSBC'];
const shifts = ['', 'SL', 'SRA', 'SRL'];
const conditions = ['JEQ', 'JNE', 'JGT', 'JGE', 'JLT', 'JLE', 'JAV', 'JNAV', 'JAC', 'JNAC',
  'JMR0S', 'JMR0NS', 'JMV', 'JNMV', 'JIXV', 'JCC'];
const hex = (n, width = 4) => '0x' + n.toString(16).toUpperCase().padStart(width, '0');
const signed = (n, width) => (n << (32 - width)) >> (32 - width);
const ioName = a => 'IO[' + hex(a, 2) + ']';

function decode(w, next, address, profile) {
  const hi = w >>> 8, lo = w & 255, r = regs[hi & 7], x = lo >>> 5, y = regs[[4, 5, 2, 3][lo & 3]];
  const mode = (lo >>> 3) & 3;
  const rel = delta => ({ operands: hex((address + 1 + delta) & 0xffffff, 6), note: '相对下一字 ' + (delta < 0 ? '' : '+') + delta });
  const ind = () => indexes[(lo >>> 2) & 3] + ', M' + ((lo >>> 4) & 3);
  const asm = (mnemonic, operands = '', extra = {}) => ({ mnemonic, operands, ...extra });
  const arith = (dst, src) => {
    const op = (lo >>> 2) & 7;
    return asm(alu[op], dst + ', ' + src + (op < 2 ? '' : ', ' + y));
  };
  if (w < 0x8000) return asm('CALL', hex(w), { target: w });
  if ((w & 0xf000) === 0x8000) {
    const delta = signed(w & 0xfff, 12);
    return asm('JMP', '', { ...rel(delta), target: (address + 1 + delta) & 0xffffff });
  }
  if ((w & 0xf000) === 0x9000) {
    const c = hi & 15, delta = signed(lo, 8);
    return c === 15 ? asm('JIRR', '条件 15（保留）') :
      asm(conditions[c], '', { ...rel(delta), target: (address + 1 + delta) & 0xffffff });
  }
  if ((w & 0xe000) === 0xa000) {
    const dm = 'DM[bank | ' + hex((w & 0x800 ? 0x100 : 0) + lo, 3) + ']';
    return w & 0x1000 ? asm('LD', r + ', ' + dm) : asm('ST', dm + ', ' + r);
  }
  if ((w & 0xe000) === 0xc000 && (w & 0x1800) !== 0x0800) {
    return asm(['MOVH', '', 'MOVL', 'MOV'][(w >>> 11) & 3], (hi & 7) < 6 ? r + ', ' + hex(lo, 2)
      : indexes[(hi & 7) - 6] + ', ' + hex(lo, 2));
  }
  if ((w & 0xf800) === 0xc800) {
    if (!(lo & 0x80)) return { ...arith('DM[' + indexes[hi & 1] + ', M' + ((hi >>> 1) & 3) + ']', regs[x & 3]), form: 'AU2' };
    if (lo & 4) return asm(['BCLR', 'BSET', 'BTOG', 'BTST'][mode], regs[2 + (hi & 1)] + ', ' + y + ', ' + (((hi & 6) << 1) | (x & 3)));
    return asm(['AND', 'OR', 'XOR', 'NOT'][mode], r + ', ' + regs[x & 3] + (mode === 3 ? '' : ', ' + y));
  }
  if ((w & 0xf800) === 0xe000) {
    if (lo & 0x80) {
      const reg = regs[hi & 3], io = ioName(lo & 127);
      return asm('MOV', hi & 4 ? reg + ', ' + io : io + ', ' + reg, { form: 'I/O' });
    }
    if (!(lo & 3)) return lo & 0x40 ? asm('LD', r + ', DM[' + ind() + ']') : asm('ST', 'DM[' + ind() + '], ' + r);
    if ((lo & 0xc3) === 0x41) return asm('LD', r + ', PROGRAM[' + ind() + ']');
    if ((lo & 0xc7) === 0x42 && mode) return asm(shifts[mode] + '.IDX', regs[2 + ((lo >>> 5) & 1)] + ', ' + r);
  }
  if ((w & 0xf800) === 0xe800) return arith(r, regs[x]);
  if ((w & 0xf800) === 0xf000 && (hi & 3) !== 3) return asm(profile === 4 ? (lo & 0x80 ? 'EMAC' : 'MACE') : 'MAC', hex(w));
  if (hi === 0xf8 && !(lo & 3)) return asm('MOV', regs[(lo >>> 2) & 7] + ', ' + regs[x]);
  if (hi === 0xf8 && (lo & 0x1e) === 2) return asm(lo & 1 ? 'POP' : 'PUSH', regs[x]);
  if ((hi & 0xfe) === 0xfa && mode) return asm(shifts[mode], regs[2 + (hi & 1)] + ', ' + regs[x] + ', ' + ((lo & 7) + 1));
  if (hi === 0xfc && (lo & 0x80)) return asm(lo & 0x40 ? 'POP' : 'PUSH', ioName(lo & 63));
  if ((w & 0xff80) === 0xfc00) return asm(lo & 0x40 ? 'DO1' : 'DO0', String(lo & 63));
  if (hi === 0xfd || hi === 0xfe) {
    if (next === undefined) return asm('.WORD', hex(w), { note: '缺少目标低字' });
    const target = (lo << 16) | next;
    return asm(hi === 0xfd ? 'CALLFF' : 'JMPFF', hex(target, 6), { size: 2, target });
  }
  const fixed = { 0xff40: 'RET', 0xff41: 'RETI', 0xff42: 'RETFF', 0xfffc: 'LOOP0', 0xfffe: 'LOOP1', 0xffff: 'NOP' };
  return fixed[w] ? asm(fixed[w]) : asm('.WORD', hex(w), { note: '未识别或当前 VM 保留' });
}

export function disassemble(words, baseWord, profile) {
  const listing = [];
  for (let offset = 0; offset < words.length; offset++) {
    const word = words[offset], address = baseWord + offset;
    const ins = decode(word, words[offset + 1], address, profile);
    listing.push({ offset, address, word, ...ins });
    if (ins.size === 2) {
      listing.push({ offset: ++offset, address: address + 1, word: words[offset], note: ins.mnemonic + ' 目标低字（操作数）' });
    }
  }
  return listing;
}
