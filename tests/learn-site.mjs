import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { lessons } from '../build/learn/lessons.js';
import { lessons as captures } from '../build/learn/captures.js';
import { cpuCases } from '../build/learn/cpu-cases.js';
import { families } from '../build/learn/catalog.js';
import { previewCpu, runCpuCase, runFragment, runSource } from '../build/learn/runner.mjs';
import { disassemble } from '../build/learn/assembly.js';
import { instructions } from '../build/learn/instructions.js';
import { programView } from '../build/learn/program-view.js';
import { lessonExercises } from '../build/learn/lesson-exercises.js';
import { comparisonRows, exerciseSource } from '../build/learn/lesson-model.js';
import { englishParts, instructionNames, instructionNameNotes, termNames } from '../build/learn/names.js';

for (const lesson of lessons) {
  test('TS lesson · ' + lesson.id, async () => {
    const { artifact, reference, execution } = await runSource(lesson.source, lesson.modules);
    assert.equal(reference, lesson.expected);
    assert.equal(execution.value, lesson.expected);
    for (const file of Object.keys(lesson.modules ?? {})) assert.ok(artifact.sourceMap.some(entry => entry.file === file));
    for (const topic of lesson.isa) assert.ok(families.some(([id]) => topic === id));
    const { compare, tests } = lessonExercises[lesson.id];
    assert.ok(compare.length >= 2 && compare.length <= 3);
    assert.ok(tests.length > 0);
    assert.equal(comparisonRows(artifact, compare).length, compare.length);
    const listing = disassemble(artifact.words, artifact.layout.programBaseWord);
    assert.deepEqual(listing.map(row => row.word), artifact.words);
    assert.ok(listing.every(row => row.mnemonic ? Object.hasOwn(instructions, row.mnemonic) : row.note.endsWith('（操作数）')));
    for (const { kind, offsetWords, symbol } of artifact.relocations) {
      if (kind === 'call24' || kind === 'jump24') {
        assert.equal(listing[offsetWords].mnemonic, kind === 'call24' ? 'CALLFF' : 'JMPFF');
        assert.equal(listing[offsetWords].target, artifact.symbols[symbol]);
        assert.equal(listing[offsetWords + 1].mnemonic, undefined);
      }
    }
  });
  for (const example of lessonExercises[lesson.id].tests) {
    test('VM exercise · ' + lesson.id + ' · ' + example.label, async () => {
      const { execution } = await runSource(exerciseSource(lesson.source, example.edits), lesson.modules);
      assert.equal(execution.value, example.expected);
    });
  }
}

test('course directory links to independent pages and keeps the editor off the homepage', async () => {
  const read = path => readFile(new URL('../build/learn/' + path, import.meta.url), 'utf8');
  const home = await read('index.html');
  assert.doesNotMatch(home, /id="course-form"/);
  assert.match(home, /"@inkwing\/engine\/":"\.\/vendor\/@inkwing\/engine\/"/);
  const importMap = html => JSON.parse(html.match(/<script type="importmap">([^<]+)<\/script>/)[1]).imports;
  assert.equal(importMap(home)['@inkwing/compiler'], './vendor/@inkwing/compiler/dist/index.js');
  assert.equal(importMap(home)['@inkwing/compiler/isa-fragment'], './vendor/@inkwing/compiler/dist/isa-fragment.js');
  const compilerTarget = import.meta.resolve('@inkwing/compiler');
  const compilerManifest = JSON.parse(await read('vendor/@inkwing/compiler/package.json'));
  assert.equal(compilerManifest.name, '@inkwing/compiler');
  assert.equal(compilerManifest.version, '0.1.1');
  assert.equal(await read('vendor/@inkwing/compiler/dist/index.js'), await readFile(new URL(compilerTarget), 'utf8'));
  assert.match(await read('vendor/@inkwing/engine/package.json'), /"name": "@inkwing\/engine"/);
  assert.ok((await readFile(new URL('../build/learn/vendor/@inkwing/engine/build/firmware/s9ke.wasm', import.meta.url))).byteLength > 0);
  const catalog = await read('lessons/index.html');
  for (const [index, lesson] of lessons.entries()) {
    assert.ok(catalog.includes('href="' + lesson.id + '.html"'));
    const html = await read('lessons/' + lesson.id + '.html');
    assert.match(html, new RegExp('data-lesson="' + lesson.id + '"'));
    assert.match(html, /aria-current="page"/);
    assert.match(html, /id="course-form"/);
    assert.match(html, /id="test-lesson"/);
    assert.match(html, /"@inkwing\/engine\/":"\.\.\/vendor\/@inkwing\/engine\/"/);
    assert.equal(importMap(html)['@inkwing/compiler'], '../vendor/@inkwing/compiler/dist/index.js');
    assert.equal(importMap(html)['@inkwing/compiler/isa-fragment'], '../vendor/@inkwing/compiler/dist/isa-fragment.js');
    const next = lessons[index + 1];
    if (next) assert.ok(html.includes('href="' + next.id + '.html">下一课'));
  }
});

for (const capture of captures) {
  test('Archived hardware case · ' + capture.id, async () => {
    const { program, value, flags, readback } = await runFragment(capture);
    assert.deepEqual(program.words, capture.words);
    assert.deepEqual({ value, flags, readback }, capture.expected);
    assert.ok(disassemble(program.words, program.baseWord, program.profile)
      .every(row => row.mnemonic ? Object.hasOwn(instructions, row.mnemonic) : row.note.endsWith('（操作数）')));
  });
}

for (const example of cpuCases) {
  test('CPU only · ' + example.id, async () => {
    const { stop, readback } = await runCpuCase(example);
    assert.deepEqual({ stop, readback }, example.expected);
  });
}

test('ISA index links to existing specifications and experiments', async () => {
  const html = await readFile(new URL('../build/learn/spec.html', import.meta.url), 'utf8');
  for (const [id, , , , , spec, experiment] of families) {
    assert.ok(html.includes('id="spec-' + spec + '"'), id);
    if (experiment) assert.ok([...captures, ...cpuCases].some(({ id }) => id === experiment), id);
  }
  for (const [mnemonic, info] of Object.entries(instructions)) assert.ok(html.includes('id="spec-' + info.spec + '"'), mnemonic);
});

test('assembly listing decodes literal stack, I/O, branch and far words', () => {
  const listing = disassemble([0xfc83, 0xe498, 0xe082, 0xe240, 0x91fd, 0xfd40, 0x4567, 0xff42, 0xfe00], 0x400100);
  assert.deepEqual(listing.map(row => [row.mnemonic, row.operands]), [
    ['PUSH', 'IO[0x03]'], ['MOV', 'X0, IO[0x18]'], ['MOV', 'IO[0x02], X0'], ['LD', 'R0, DM[Ix0, M0]'],
    ['JNE', '0x400102'], ['CALLFF', '0x404567'], [undefined, undefined], ['RETFF', ''], ['.WORD', '0xFE00'],
  ]);
  assert.equal(listing[6].note, 'CALLFF 目标低字（操作数）');
  assert.equal(listing[8].note, '缺少目标低字');
});

test('glossary highlights mnemonic letters in order and labels unconfirmed names', () => {
  const picked = name => englishParts(name).filter(part => part.picked).map(part => part.text).join('').toUpperCase();
  assert.deepEqual(Object.keys(instructionNames).sort(), Object.keys(instructions).sort());
  const incomplete = { JMPFF: 'JMP', CALLFF: 'CALL', RETFF: 'RET', JAC: 'JC', JNAC: 'JNC', MACE: 'MAC', EMAC: 'MAC' };
  for (const [name, english] of Object.entries(instructionNames)) {
    if (!english || Object.hasOwn(incomplete, name)) assert.ok(instructionNameNotes[name], name);
    if (english) assert.equal(picked(english), incomplete[name] ?? name.replace('.', ''), name);
  }
  assert.equal(instructionNames.JIRR, null);
  assert.deepEqual(englishParts(instructionNames.MOV), [{ text: 'Mov', picked: true }, { text: 'e', picked: false }]);
  assert.equal(englishParts(termNames.SSF.english).map(part => part.text).join(''), 'System Status Flag');
  for (const [name, info] of Object.entries(termNames)) assert.equal(picked(info.english), name);
});

test('an edited infinite loop is stopped by the execution budget', async () => {
  await assert.rejects(runSource('function main():u16 { while (true) {} return 1; }'), /budget/);
});

test('CPU primer: subtracting equal values lights ZF and takes the branch', async () => {
  const [loaded, difference, branch] = await previewCpu(5);
  assert.deepEqual([loaded.x, loaded.y, loaded.pc], [5, 5, 0x4002]);
  assert.deepEqual([difference.result, difference.flags & 1, difference.pc], [0, 1, 0x4003]);
  assert.equal(branch.pc, 0x4005);
  const [, nonzero, fallthrough] = await previewCpu(3);
  assert.deepEqual([nonzero.result, nonzero.flags & 1, fallthrough.pc], [2, 0, 0x4004]);
});

test('teaching listing folds wrapper and stack setup while retaining TS calls and returns', async () => {
  const { artifact } = await runSource('function helper(x:u16):u16 { return x+1; }\nfunction main():u16 { return helper(41); }');
  const all = programView(artifact);
  assert.deepEqual(all.map(row => row.word), artifact.words);
  const focused = all.filter(row => !row.routine);
  assert.ok(focused.length < all.length);
  assert.ok(all.some(row => row.symbol === 'fn.main' && row.routine));
  assert.ok(all.some(row => row.routine === '恢复栈帧' && row.position));
  assert.ok(focused.some(row => row.mnemonic === 'CALLFF' && row.symbol === 'fn.helper' && row.position.line === 2));
  assert.ok(focused.some(row => row.mnemonic === 'ADD' && row.position.line === 1));
  assert.ok(focused.some(row => row.mnemonic === 'RETFF' && row.position.line === 2));
  const { execution } = await runSource('function main(): u16 { const x: u16 = 0x8001; return (x << 3) | (x >> 13); }');
  assert.equal(execution.value, 12, 'fixed-width rotate example wraps the high bit into the low bits');
});
