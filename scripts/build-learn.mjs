import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { lessons } from '../learn/lessons.js';
import { lessonExercises } from '../learn/lesson-exercises.js';

const root = new URL('../', import.meta.url);
const out = new URL('build/learn/', root);
const engineEncoder = new URL(import.meta.resolve('@inkwing/engine/compiler/encoder.js'));
const engineRoot = new URL('../', engineEncoder);
const compilerEntry = new URL(import.meta.resolve('@inkwing/compiler'));
const compilerRoot = new URL('../', compilerEntry);
const browserImports = (prefix) => {
  const vendor = prefix + 'vendor/@inkwing/';
  return '<script type="importmap">' + JSON.stringify({ imports: {
    '@inkwing/engine/': vendor + 'engine/',
    '@inkwing/compiler': vendor + 'compiler/dist/index.js',
    '@inkwing/compiler/isa-fragment': vendor + 'compiler/dist/isa-fragment.js',
  } }) + '</script>';
};
const escape = value => value.replace(/[&<>"']/g, ch =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const inline = line => escape(line).replace(/\x60([^\x60]+)\x60/g, '<code>$1</code>')
  .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\\\|/g, '|');
const columns = line => line.slice(1, -1).split(/(?<!\\)\|/).map(cell => inline(cell.trim()));

// Render the checked-in reference's small Markdown subset without a browser
// parser or dependency. It is the same source used by the Core README.
function renderSpec(source) {
  const blocks = [];
  for (const block of source.trim().split(/\n\s*\n/)) {
    const lines = block.split('\n');
    if (block.startsWith('|')) {
      const row = (line, tag) => '<tr>' + columns(line).map(cell => `<${tag}>${cell}</${tag}>`).join('') + '</tr>';
      blocks.push('<div class="table-wrap"><table><thead>' + row(lines[0], 'th') +
        '</thead><tbody>' + lines.slice(2).map(line => row(line, 'td')).join('') + '</tbody></table></div>');
    } else if (/^#{1,3} /.test(block)) {
      const [, hashes, heading] = /^(#{1,3}) (.*)$/.exec(block);
      const number = heading.match(/^\d+(?:\.\d+)?/)?.[0];
      blocks.push(`<h${hashes.length}${number ? ' id="spec-' + number.replace('.', '-') + '"' : ''}>${inline(heading)}</h${hashes.length}>`);
    } else if (block.startsWith('> ')) {
      blocks.push('<blockquote>' + inline(lines.map(line => line.replace(/^> ?/, '')).join(' ')) + '</blockquote>');
    } else if (block.startsWith('- ')) {
      blocks.push('<ul>' + block.slice(2).split(/\n- /).map(item => '<li>' + inline(item.replace(/\n\s*/g, ' ')) + '</li>').join('') + '</ul>');
    } else {
      blocks.push('<p>' + inline(lines.join(' ')) + '</p>');
    }
  }
  return blocks.join('\n');
}

await rm(out, { recursive: true, force: true });
await cp(new URL('learn/', root), out, { recursive: true });
await mkdir(new URL('vendor/@inkwing/', out), { recursive: true });
const stagedEngine = new URL('vendor/@inkwing/engine/', out);
await cp(engineRoot, stagedEngine, { recursive: true });
const stagedCompiler = new URL('vendor/@inkwing/compiler/', out);
await mkdir(stagedCompiler, { recursive: true });
await cp(new URL('dist/', compilerRoot), new URL('dist/', stagedCompiler), { recursive: true });
for (const file of ['package.json', 'LICENSE']) {
  await cp(new URL(file, compilerRoot), new URL(file, stagedCompiler));
}
const [home, dialog, workspace] = await Promise.all([
  readFile(new URL('learn/index.html', root), 'utf8'),
  readFile(new URL('scripts/instruction-dialog.html', root), 'utf8'),
  readFile(new URL('scripts/lesson-workspace.html', root), 'utf8'),
]);
await writeFile(new URL('index.html', out), home.replace('<!-- PACKAGE_IMPORT_MAP -->', () => browserImports('./'))
  .replace('<!-- INSTRUCTION_DIALOG -->', () => dialog));
const lessonDir = new URL('lessons/', out);
await mkdir(lessonDir, { recursive: true });
const file = lesson => lesson.id + '.html';
const title = lesson => escape(lesson.title.replace(/^\d+ · /, ''));
const lessonImportMap = browserImports('../');
const lessonNav = '<header class="top"><a class="brand" href="../">INKWING <span>/</span> CORE</a>' +
  '<nav aria-label="站点导航"><a href="../#overview">总览</a><a href="../#cpu">指令集</a>' +
  '<a href="./">课程目录</a><a href="../spec.html">详细规格</a><a href="../#lab">指令实验</a></nav></header>';
const page = (heading, body, scripts = '') => `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${heading} · Inkwing Core</title><link rel="stylesheet" href="../learn.css">${lessonImportMap}${scripts}</head>
<body>${lessonNav}${body}</body></html>\n`;
const tracks = [
  ['01 / 运算', lessons.slice(0, 5)],
  ['02 / 分支与循环', lessons.slice(5, 9)],
  ['03 / 函数与调用', lessons.slice(9)],
];
const trackHtml = tracks.map(([name, items]) => `<section class="lesson-track"><h2>${name}</h2>
  <ol start="${lessons.indexOf(items[0]) + 1}">${items.map(item =>
    `<li><a href="${file(item)}">${title(item)}</a><span class="subtle">${escape(item.summary)}</span></li>`).join('')}</ol></section>`).join('');
await writeFile(new URL('index.html', lessonDir), page('S9KE 课程目录', `<main class="lesson-catalog">
<p class="eyebrow">S9KE / TYPESCRIPT</p><h1>课程目录</h1><p>每课一页。先读例子，再改一处，用 VM 验证自己的预测。</p>
${trackHtml}</main>`));
for (const [i, lesson] of lessons.entries()) {
  if (!lessonExercises[lesson.id]) throw Error('课程缺少对照和测试：' + lesson.id);
  const previous = lessons[i - 1], next = lessons[i + 1];
  const navLink = (item, text) => item ? `<a href="${file(item)}">${text} · ${title(item)}</a>` : '<a href="./">返回课程目录</a>';
  const outline = tracks.map(([name, items]) => `<p class="eyebrow">${name}</p><ol start="${lessons.indexOf(items[0]) + 1}">${items.map(item =>
    `<li><a href="${file(item)}"${item === lesson ? ' aria-current="page"' : ''}>${title(item)}</a></li>`).join('')}</ol>`).join('');
  const controls = workspace.replace('<!-- CHALLENGE -->', () => escape(lesson.challenge))
    .replace('<!-- SOURCE -->', () => escape(lesson.source));
  const lessonDialog = dialog.replace('href="#assembly"', 'href="../#assembly"');
  await writeFile(new URL(file(lesson), lessonDir), page(title(lesson), `<main class="lesson-page">
<div class="course-grid">
  <aside class="course-nav"><details id="lesson-outline"><summary>课程目录</summary><nav id="lessons" aria-label="课程目录">${outline}</nav></details></aside>
  <article id="lesson" data-lesson="${lesson.id}" aria-labelledby="lesson-title">
    <p class="eyebrow">第 ${i + 1} / ${lessons.length} 课</p><h1 id="lesson-title">${title(lesson)}</h1>
    <p class="lesson-lead">${escape(lesson.summary)}</p>
    <ul class="lesson-explain">${lesson.explain.map(text => '<li>' + escape(text) + '</li>').join('')}</ul>
    <section class="lesson-part" aria-labelledby="compare-title">
      <h2 id="compare-title">TS 与汇编对照</h2>
      <p class="hint">只列出本课要看的几条指令，来自原示例的实际编译结果。点助记符可查看说明。</p>
      <p id="comparison-status" class="status" role="status">正在载入对照…</p>
      <div class="table-wrap" id="comparison" hidden><table role="table"><thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">TS 源码</th><th scope="col" role="columnheader">S9KE 汇编</th><th scope="col" role="columnheader">怎么看</th></tr></thead><tbody id="compare-rows" role="rowgroup"></tbody></table></div>
    </section>
    ${controls}
    <nav class="lesson-pagination" aria-label="相邻课程">${navLink(previous, '← 上一课')}${navLink(next, '下一课 →')}</nav>
  </article>
</div></main>${lessonDialog}`, '<script type="module" src="../lesson-page.js"></script>'));
}

const source = await readFile(new URL('docs/board-test/s9ke-instruction-reference.md', root), 'utf8');
await writeFile(new URL('spec.html', out), `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>S9KE 指令参考 · Inkwing Core</title><link rel="stylesheet" href="learn.css"></head>
<body><header class="top"><a class="brand" href="./">INKWING <span>/</span> CORE</a><nav aria-label="站点导航"><a href="index.html#overview">总览</a><a href="index.html#cpu">指令集</a><a href="lessons/">课程目录</a><a href="spec.html">详细规格</a><a href="index.html#lab">指令实验</a></nav></header>
<main class="spec"><article class="panel">${renderSpec(source)}</article></main></body></html>
`);
console.log('Learning site: ' + fileURLToPath(out));
