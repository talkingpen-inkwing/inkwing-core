import { disassemble } from './assembly.js';

export function programView(artifact) {
  const positions = new Map();
  const returnFrame = new Set();
  const returns = new Set(artifact.ir.functions.flatMap(fn =>
    fn.instructions.flatMap((ins, index) => ins.op === 'return' ? [fn.definition.name + ':' + index] : [])));
  for (const entry of artifact.sourceMap) {
    const isReturn = returns.has(entry.function + ':' + entry.irIndex);
    for (let address = entry.programWord; address < entry.endWordExclusive; address++) positions.set(address, entry);
    // The C1 epilogue ends in MOV, MOV, POP, RETFF. Show RETFF at the
    // return statement and fold the three frame restore words.
    if (isReturn) {
      const end = entry.endWordExclusive;
      const tail = artifact.words.slice(end - artifact.layout.programBaseWord - 4, end - artifact.layout.programBaseWord);
      if (tail.join(',') === [0xe483, 0xe098, 0xfcc3, 0xff42].join(',')) {
        for (let address = end - 4; address < end - 1; address++) returnFrame.add(address);
      }
    }
  }
  const names = new Map(artifact.relocations.map(r => [r.offsetWords, r.symbol]));
  return disassemble(artifact.words, artifact.layout.programBaseWord).map(ins => {
    const position = positions.get(ins.address);
    const stack = ins.mnemonic === 'PUSH' || ins.mnemonic === 'POP';
    const routine = !position ? '启动、收尾或函数栈帧' : returnFrame.has(ins.address) ? '恢复栈帧' :
      stack ? '暂存或取回值' : '';
    return { ...ins, position, routine, symbol: names.get(ins.offset) };
  });
}
