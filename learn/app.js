import { lessons as captures } from './captures.js';
import { cpuCases } from './cpu-cases.js';
import { families } from './catalog.js';
import { flagNames, hex, previewCpu, registerNames, runCpuCase, runFragment } from './runner.mjs';
import { disassemble } from './assembly.js';
import { assemblyBasics, instructions, instructionSupport, supportLabels, vmGroups } from './instructions.js';
import { instructionNames, termNames } from './names.js';

import { $, make, link, rows, status, badge, instructionButton, assemblyCell, englishName, termButton } from './ui.js';

const options = [...captures, ...cpuCases];
const instructionDialog = $('instruction-dialog');
let experiment;

function renderInstructionIndex() {
  const query = $('assembly-search').value.trim().toLowerCase();
  const matches = Object.entries(instructions).filter(([name, info]) =>
    [name, instructionNames[name]?.replace(/[\[\]]/g, '') ?? '', info.summary, info.note,
      supportLabels[instructionSupport(name)]].some(text => text.toLowerCase().includes(query)));
  rows('assembly-index', matches.map(([name, info]) => [
    instructionButton(name), englishName(instructionNames[name] ?? '—'), info.summary,
    badge(instructionSupport(name)), link('spec.html#spec-' + info.spec, '详细规格'),
  ]));
  $('assembly-count').textContent = matches.length ? matches.length + ' 条' : '没有找到符合条件的指令。';
}

$('assembly-search').addEventListener('input', renderInstructionIndex);
$('instruction-index').addEventListener('click', () => {
  $('assembly-lookup').open = true;
  instructionDialog.close();
});

for (const [kind, explanation, spec] of vmGroups) {
  const item = make('li', '');
  item.append(badge(kind), ' ', explanation, ' ', link('spec.html#spec-' + spec, '参考'));
  $('vm-support').append(item);
}
for (const [mnemonic, operands, explanation] of assemblyBasics) {
  const item = make('div', '');
  item.append(assemblyCell({ mnemonic, operands }), make('p', explanation));
  if (instructionNames[mnemonic]) {
    const english = make('div', '');
    english.className = 'english-gloss';
    english.append(englishName(instructionNames[mnemonic]));
    item.append(english);
  }
  $('assembly-basics').append(item);
}
for (const node of document.querySelectorAll('[data-term]')) {
  node.replaceChildren(termButton(node.dataset.term));
}
rows('term-index', Object.entries(termNames).map(([name, info]) =>
  [termButton(name), englishName(info.english)]));

let introStep = 0;
let introRequest = 0;
const introButtons = ['放好输入', '做减法', '决定跳不跳'].map((name, index) => {
  const button = make('button', (index + 1) + '. ' + name);
  button.type = 'button';
  button.className = 'secondary';
  button.addEventListener('click', () => { introStep = index; drawCpu(); });
  $('cpu-steps').append(button);
  return button;
});
async function drawCpu() {
  const request = ++introRequest;
  const step = introStep;
  introButtons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === step)));
  try {
    const states = await previewCpu(Number($('cpu-input').value));
    if (request !== introRequest) return;
    const { x, y, result, flags, pc } = states[step];
    $('cpu-x-value').textContent = x;
    $('cpu-y-value').textContent = y;
    $('cpu-r-value').textContent = step > 0 ? result : '—';
    $('cpu-z-value').textContent = step > 0 ? 'ZF = ' + (flags & 1) : '—';
    $('cpu-pc-value').textContent = step > 1 ? hex(pc, 6) : '—';
    $('cpu-stage').textContent = '步骤 0' + (step + 1) + ' / 03';
    document.querySelector('.cpu-diagram').dataset.step = String(step + 1);
    const active = [['x', 'y'], ['alu', 'r', 'ssf'], ['ssf', 'pc']][step];
    for (const id of ['x', 'y', 'alu', 'r', 'ssf', 'pc']) $('cpu-' + id).classList.toggle('is-active', active.includes(id));
    const readout = step === 0 ? 'MOV 把 ' + x + ' 和 ' + y + ' 分别放进 X0 和 Y0。'
      : step === 1 ? 'SUB 算出 ' + x + ' − ' + y + ' = ' + result + '；' + (flags & 1 ? '结果是零，ZF 亮。' : '结果不是零，ZF 不亮。')
      : flags & 1 ? 'ZF=1，JEQ 跳到 equal（' + hex(pc, 6) + '）。' : 'ZF=0，JEQ 不跳，继续读下一条（' + hex(pc, 6) + '）。';
    $('cpu-readout').textContent = readout;
  } catch (error) {
    if (request === introRequest) $('cpu-readout').textContent = '无法载入 VM 演示：' + error.message;
  }
}
$('cpu-input').addEventListener('change', drawCpu);

for (const category of new Set(options.map(item => item.category))) {
  const group = document.createElement('optgroup');
  group.label = category;
  for (const item of options.filter(item => item.category === category)) {
    const option = make('option', item.title);
    option.value = item.id;
    group.append(option);
  }
  $('capture').append(group);
}

function registerLabel(index) {
  if (index === 'GIE') return 'IO[0x20]（GIE）';
  return registerNames[index] ?? 'RAM[' + hex(index < 24 ? 0x0d00 + index - 16 : 0x0d20 + index - 24) + ']';
}
const flags = value => flagNames.filter((_, index) => value & (1 << index)).join(' ') || '无置位';
function readbackLabel(index, value) {
  return hex(value) + (Number(index) === 8 ? ' · ' + flags(value) : '');
}

function loadExperiment() {
  experiment = options.find(({ id }) => id === $('capture').value);
  const isCapture = typeof experiment.ts === 'string';
  $('capture-description').textContent = experiment.description;
  const seeds = [...(experiment.seed ?? []).map(([index, value]) => registerLabel(index) + '=' + hex(value)),
    ...(experiment.io ?? []).map(([index, value]) => 'IO[' + hex(index, 2) + ']=' + hex(value))];
  $('capture-seed').textContent = (isCapture ? '实板归档 · profile ' + experiment.profile : '仅 CPU VM · 固定机器字') +
    '｜显式初值：' + (seeds.join('，') || '无；使用隔离夹具默认值');
  $('fragment').value = isCapture ? experiment.ts : experiment.words.map(word => hex(word)).join(' ');
  $('fragment').readOnly = !isCapture;
  $('reset-fragment').hidden = !isCapture;
  $('lab-output').hidden = true;
  status('lab-status', '执行后显示机器字、寄存器和轨迹。');
}

$('capture').addEventListener('change', loadExperiment);
$('reset-fragment').addEventListener('click', loadExperiment);
$('fragment').addEventListener('input', () => {
  $('lab-output').hidden = true;
  status('lab-status', '片段已修改，请重新运行。');
});
$('lab-form').addEventListener('submit', async event => {
  event.preventDefault();
  const selected = experiment;
  const source = $('fragment').value;
  const isCapture = typeof selected.ts === 'string';
  $('run-lab').disabled = true;
  $('lab-output').hidden = true;
  status('lab-status', '执行中…');
  try {
    const result = isCapture ? await runFragment(selected, source) : await runCpuCase(selected);
    if (selected !== experiment || source !== $('fragment').value) return;
    const original = !isCapture || (result.program.words.length === selected.words.length &&
      result.program.words.every((word, i) => word === selected.words[i]));
    const expected = original ? selected.expected : null;
    const match = !expected || (result.stop === (expected.stop ?? 5) &&
      (!isCapture || (result.value === expected.value && result.flags === expected.flags)) &&
      Object.entries(expected.readback).every(([i, value]) => result.readback[i] === value));
    rows('registers', Object.entries(result.readback).map(([i, value]) => {
      const want = expected?.readback[i];
      const actual = make('code', readbackLabel(i, value));
      if (want !== undefined && want !== value) actual.className = 'register-diff';
      return [registerLabel(i), actual, want === undefined ? '—' : readbackLabel(i, want)];
    }));
    rows('listing', disassemble(result.program.words, result.program.baseWord, result.program.profile)
      .map(ins => [hex(ins.address, 6), hex(ins.word), assemblyCell(ins)]));
    rows('trace', result.trace.map(([step, pc, word, ssf, r0, r1]) => [step, hex(pc, 6), hex(word), hex(ssf), hex(r0), hex(r1)]));
    $('lab-output').hidden = false;
    status('lab-status', !match ? 'VM 与预期不同。' : !original ? '片段已执行；改动后的机器字没有对应的实板归档。'
      : isCapture ? 'VM 与实板归档一致。' : result.stop === 4 ? 'VM 按预期严格停止（status 4）。' : 'VM 与本实验预期一致。', !match);
  } catch (error) {
    if (selected === experiment && source === $('fragment').value) status('lab-status', error.message, true);
  } finally {
    $('run-lab').disabled = false;
  }
});

rows('families', families.map(([id, title, mnemonics, summary, ts, spec, example]) => {
  const label = make('span', title);
  label.id = 'isa-' + id;
  label.append(make('br', ''), make('code', mnemonics));
  const refs = make('span', '');
  refs.append(link('spec.html#spec-' + spec, '规格'));
  if (example) {
    const open = link('#lab', '运行实验');
    open.addEventListener('click', () => { $('capture').value = example; loadExperiment(); });
    refs.append(' · ', open);
  }
  return [label, summary, ts, refs];
}));

loadExperiment();
renderInstructionIndex();
drawCpu();
