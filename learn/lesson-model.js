import { programView } from './program-view.js';

export function comparisonRows(artifact, selectors) {
  const listing = programView(artifact);
  const files = new Map((artifact.program.moduleFiles ?? [artifact.program])
    .map(({ file, source }) => [file, source.split(/\r?\n/)]));
  return selectors.map(({ line, file = 'main.ts', mnemonic, note }) => {
    const ts = files.get(file)?.[line - 1]?.trim();
    const ins = listing.find(row => row.position?.file === file && row.position.line === line &&
      row.mnemonic === mnemonic && !row.routine);
    if (!ts || !ins) throw Error(`找不到示例的指令：${file}:${line} ${mnemonic}`);
    return { ts, ins, note };
  });
}

export function exerciseSource(source, edits) {
  for (const [before, after] of edits) {
    const first = source.indexOf(before);
    if (!before || first < 0 || source.indexOf(before, first + before.length) >= 0) {
      throw Error('找不到唯一的练习修改位置：' + before);
    }
    source = source.slice(0, first) + after + source.slice(first + before.length);
  }
  return source;
}
