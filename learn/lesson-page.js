import { lessons } from './lessons.js';
import { lessonExercises } from './lesson-exercises.js';
import { comparisonRows, exerciseSource } from './lesson-model.js';
import { hex, runSource } from './runner.mjs';
import { programView } from './program-view.js';
import { highlight, highlightedEditor } from './highlight.js';
import { $, make, rows, status, assemblyCell } from './ui.js';

const lesson = lessons.find(item => item.id === $('lesson').dataset.lesson);
const exercise = lessonExercises[lesson.id];
const sourceInput = $('source');
const refreshEditor = highlightedEditor(sourceInput, $('source-highlight'));
let programRows = [];
let programSources = new Map();
let sourceRevision = 0;

function loadSource(source) {
  sourceRevision++;
  sourceInput.value = source;
  sourceInput.scrollTop = sourceInput.scrollLeft = 0;
  refreshEditor();
  $('course-output').hidden = true;
  $('show-routine').checked = false;
  status('course-status', '先预测返回值，再运行。');
}

const modules = Object.entries(lesson.modules ?? {});
$('modules').hidden = !modules.length;
if (modules.length) {
  highlight(modules.map(([file, source]) => '// ' + file + '\n' + source).join('\n\n'), $('module-source'));
}
$('instruction-index').addEventListener('click', () => $('instruction-dialog').close());
$('lesson-outline').open = !matchMedia('(max-width: 700px)').matches;
loadSource(lesson.source);

function resultValue(value, type) {
  return type === 'bool' ? String(Boolean(value)) + ' (' + value + ')' : value + ' · ' + hex(value, type === 'u32' ? 8 : 4);
}

function metrics(data) {
  $('course-metrics').replaceChildren(...data.map(([label, value]) => {
    const block = make('div', '');
    block.append(make('dt', label), make('dd', value));
    return block;
  }));
}

function renderProgram(artifact) {
  programRows = programView(artifact);
  programSources = new Map((artifact.program.moduleFiles ?? [artifact.program])
    .map(({ file, source }) => [file, source.split(/\r?\n/)]));
  renderListing();

}

function renderListing() {
  const shown = $('show-routine').checked ? programRows : programRows.filter(row => !row.routine);
  rows('words', shown.map((ins, index) => {
    const pos = ins.position;
    const previous = shown[index - 1]?.position;
    const location = make('span', [pos ? pos.file + ':' + pos.line + ':' + pos.column : '', ins.routine].filter(Boolean).join(' · '));
    if (pos && (previous?.file !== pos.file || previous?.line !== pos.line)) {
      const text = programSources.get(pos.file)?.[pos.line - 1]?.trim();
      if (text) {
        const snippet = make('code', '');
        snippet.className = 'source-snippet';
        highlight(text, snippet);
        location.append(snippet);
      }
    }
    return [hex(ins.address, 6), hex(ins.word), assemblyCell(ins), location];
  }));
  $('listing-count').textContent = '显示 ' + shown.length + ' / ' + programRows.length + ' 个 word';
}
$('show-routine').addEventListener('change', renderListing);


// Compile the original example once for the comparison and its VM check.
const originalRun = runSource(lesson.source, lesson.modules);
originalRun.then(({ artifact }) => {
  rows('compare-rows', comparisonRows(artifact, exercise.compare).map(({ ts, ins, note }) => {
    const source = make('code', '');
    highlight(ts, source);
    return [source, assemblyCell(ins), note];
  }));
  $('comparison').hidden = false;
  $('comparison-status').hidden = true;
}).catch(error => status('comparison-status', error.message, true));

$('course-form').addEventListener('submit', async event => {
  event.preventDefault();
  const revision = sourceRevision;
  const source = sourceInput.value;
  const original = source === lesson.source;
  $('run-course').disabled = true;
  $('course-output').hidden = true;
  status('course-status', '编译并执行中…');
  try {
    const { artifact, reference, execution } = await (original ? originalRun : runSource(source, lesson.modules));
    if (revision !== sourceRevision) return;
    const type = artifact.report.returnType;
    const match = !original || execution.value === lesson.expected;
    metrics([['VM 返回', resultValue(execution.value, type)], ['源码求值', resultValue(reference, type)],
      ['机器字', artifact.words.length], ['执行指令', execution.instructions]]);
    renderProgram(artifact);
    $('course-output').hidden = false;
    status('course-status', match ? (original ? 'VM、源码求值和本课预期一致。' : '修改后的 VM 与源码求值一致。')
      : 'VM 与源码求值一致，但与本课预期不同。', !match);
  } catch (error) {
    if (revision === sourceRevision) status('course-status', error.message, true);
  } finally {
    $('run-course').disabled = false;
  }
});
$('reset-source').addEventListener('click', () => loadSource(lesson.source));
sourceInput.addEventListener('input', () => {
  sourceRevision++;
  $('course-output').hidden = true;
  status('course-status', '源码已修改，请重新运行。');
});

for (const example of exercise.tests) {
  const button = make('button', '载入练习：' + example.label);
  button.className = 'secondary';
  button.type = 'button';
  button.addEventListener('click', () => {
    loadSource(exerciseSource(lesson.source, example.edits));
    sourceInput.focus();
    status('course-status', '已载入：' + example.label + '。先预测，再运行。');
  });
  $('exercise-loaders').append(button);
}

$('test-lesson').addEventListener('click', async () => {
  $('test-lesson').disabled = true;
  $('test-output').hidden = true;
  status('test-status', '正在运行本课用例…');
  try {
    const examples = [{ label: '原示例', expected: lesson.expected }, ...exercise.tests];
    const results = [];
    for (const example of examples) {
      try {
        const { execution } = await (example.edits ?
          runSource(exerciseSource(lesson.source, example.edits), lesson.modules) : originalRun);
        results.push({ example, value: execution.value, pass: execution.value === example.expected });
      } catch (error) {
        results.push({ example, value: error.message, pass: false });
      }
    }
    rows('test-results', results.map(({ example, value, pass }) => [
      example.label, example.expected, value,
      Object.assign(make('span', pass ? '通过' : '失败'), { className: pass ? 'test-pass' : 'register-diff' }),
    ]));
    $('test-output').hidden = false;
    const passed = results.filter(result => result.pass).length;
    status('test-status', '通过 ' + passed + ' / ' + results.length + ' 个用例。', passed !== results.length);
  } finally {
    $('test-lesson').disabled = false;
  }
});
