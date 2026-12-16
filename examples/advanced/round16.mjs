// Experimental C1 target package. The same round is emitted for both counters.
import { Assembler, enc } from '@inkwing/engine/compiler/encoder.js';

export const packages = { '@s9ke/word-kernels': { mix16x8: '__mix16x8' } };

export function round16Binding({ hardwareLoop = true } = {}) {
  const a = new Assembler();
  // At entry SP is above the three u16 arguments and the two return words.
  a.emit(enc.ioRead(0, 0x18));
  for (const [offset, register] of [[-5, 1], [-4, 4], [-3, 5]]) {
    a.emit(...enc.imm(5, offset & 0xffff), enc.alu('add', 2, 0, 5), enc.ioWrite(2, 2), enc.load(register));
  }
  a.emit(enc.mov(2, 1));
  if (hardwareLoop) a.emit(0xfc07); // DO0 7: eight passes
  else a.emit(...enc.imm(1, 8));
  a.label('round');
  a.emit(enc.alu('add', 2, 2, 4),
    enc.shift(3, 2, 'left', 3), enc.shift(2, 2, 'right', 8), enc.shift(2, 2, 'right', 5),
    enc.logic('or', 2, 2, 3), enc.logic('xor', 2, 2, 5));
  if (hardwareLoop) a.emit(0xfffc); // LOOP0
  else {
    a.emit(0xe924); // DEC X1, X1
    a.transfer('rel8', 'round', 'nz');
  }
  a.emit(enc.retff);
  return {
    name: '__mix16x8', abi: 'c1-far-le16', stackWords: 2, ret: 'u16',
    params: ['value', 'addend', 'mask'].map(name => ({ name, type: 'u16' })),
    words: a.link(0x4000).words,
  };
}
