import { compileModules } from './compiler/modules.js';
import { evaluate } from './compiler/reference.js';
import { compileIsaFragment } from './compiler/isa-fragment.js';
import { createCore, runArtifact } from './vm/s9ke/function-fixture.mjs';

export const registerNames = ['X0', 'X1', 'R0', 'R1', 'Y0', 'Y1', 'MR0', 'MR1',
  'SSF', 'MR2', 'Ix0', 'Ix1', 'Iy0', 'Iy1', 'Ix2', 'Iy2'];
export const flagNames = ['ZF', 'NF', 'CF', 'AV', 'MV', 'IV'];
export const hex = (value, width = 4) => '0x' + value.toString(16).toUpperCase().padStart(width, '0');

export async function runSource(source, modules = {}) {
  if (source.length > 16384) throw Error('源码最多 16,384 字符。');
  const artifact = compileModules({ file: 'main.ts', source }, {
    loadModule(specifier, fromFile) {
      const root = new URL('https://lesson.invalid/');
      const url = new URL(specifier, new URL(fromFile, root));
      const file = url.pathname.slice(1) + (url.pathname.endsWith('.ts') ? '' : '.ts');
      if (url.origin !== root.origin || !Object.hasOwn(modules, file)) throw Error('找不到本课的模块：' + specifier);
      return { file, source: modules[file] };
    },
  });
  const reference = Number(evaluate(artifact.program));
  const execution = await runArtifact(artifact, { budget: 100000 });
  if (execution.value !== reference) throw Error('VM 与源码参考求值结果不同。');
  return { artifact, reference, execution };
}

// The original test firmware's setup, reduced to CPU, scratch RAM and an
// isolated return breakpoint. No USB service or ROM is executed here.
export async function runFragment(capture, source = capture.ts) {
  const program = compileIsaFragment({ language: 'ts', source, profile: capture.profile });
  const result = await executeFragment(program, capture);
  if (result.stop !== 5) throw Error(`片段未正常返回：status=${result.stop}，PC=${hex(result.pc, 6)}，最后机器字=${hex(result.lastWord)}`);
  return result;
}

export async function runCpuCase(example) {
  const program = { words: example.words, baseWord: 0x7e80, profile: 0,
    listing: example.listing.map(([offset, text]) => ({ offset, word: example.words[offset], text })) };
  return executeFragment(program, { seed: [], readback: [2, 8], ...example });
}

export async function previewCpu(y) {
  const core = await createCore();
  const start = 0x4000;
  core.s9_reset(start);
  core.s9_set(11, 0);
  // MOV X0,5; MOV Y0,y; SUB R0,X0,Y0; JEQ +1; NOP; NOP (equal)
  [0xd805, 0xdc00 | y, 0xea10, 0x9001, 0xffff, 0xffff]
    .forEach((word, i) => core.s9_write(0, start + i, word));
  return [2, 1, 1].map(steps => {
    core.s9_run(steps);
    return { x: core.s9_get(16), y: core.s9_get(20), result: core.s9_get(18), flags: core.s9_read(2, 0), pc: core.s9_get(0) };
  });
}

async function executeFragment(program, capture) {
  const core = await createCore();
  const returnPc = 0x7ef0;
  const stackBase = 0x0100;
  core.s9_reset(program.baseWord);
  core.s9_set(11, 8 | (program.profile === 3 || program.profile === 4 ? 4 : 0));
  core.s9_set(12, returnPc);
  for (const [offset, word] of program.words.entries()) core.s9_write(0, program.baseWord + offset, word);
  core.s9_write(0, program.baseWord + program.words.length, 0xff42);
  core.s9_write(1, stackBase, returnPc);
  core.s9_write(1, stackBase + 1, 0);
  core.s9_write(2, 0x18, stackBase + 2);
  const specials = [0, 0x19, 2, 3, 0x13, 0x14, 0x1e, 0x1f];
  for (const [io, value] of [[5, 1], [6, 0xffff], [9, 1], [10, 0xffff],
    ...specials.slice(2, 6).map(io => [io, 0x0d20])]) core.s9_write(2, io, value);
  if (program.profile === 1) core.s9_write(2, 0x0d, 0x0c);
  if (program.profile === 4) {
    for (const [io, value] of [[0x17, 0x2000], [0x1e, 0x0d20], [0x1f, 0x0d24], [0x2c, 1], [0x2e, 1]]) core.s9_write(2, io, value);
  }
  const scratch = index => index < 24 ? 0x0d00 + index - 16 : 0x0d20 + index - 24;
  for (const [index, value] of capture.seed) {
    if (index < 8) core.s9_set(16 + index, value);
    else if (index < 16) core.s9_write(2, specials[index - 8], value);
    else core.s9_write(1, scratch(index), value);
  }
  for (const [io, value] of capture.io ?? []) core.s9_write(2, io, value);
  for (const [address, value] of capture.programData ?? []) core.s9_write(0, address, value);
  core.s9_run(4096);
  const stop = core.s9_get(1), pc = core.s9_get(0), lastWord = core.s9_get(4);
  if (stop === 5 && (pc !== returnPc || core.s9_read(2, 0x18) !== stackBase)) throw Error('VM 返回地址或 SP 不符合隔离夹具约定。');
  const read = index => index === 'GIE' ? core.s9_read(2, 0x20) : index < 8 ? core.s9_get(16 + index) : index < 16
    ? core.s9_read(2, specials[index - 8]) : core.s9_read(1, scratch(index));
  const readback = Object.fromEntries(capture.readback.map(index => [index, read(index)]));
  const trace = Array.from({ length: core.s9_get(10) }, (_, i) =>
    Array.from({ length: 6 }, (_, field) => core.s9_trace_get(i, field)));
  return { program, value: read(2), flags: read(8), readback, trace, stop, pc, lastWord };
}
