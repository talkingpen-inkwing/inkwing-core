import { hex } from './runner.mjs';
import { instructions, instructionSupport, supportLabels } from './instructions.js';
import { englishParts, instructionNames, instructionNameNotes, termNames } from './names.js';

export const $ = id => document.getElementById(id);
export const make = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
export const link = (href, text) => Object.assign(make('a', text), { href });
export function rows(target, data) {
  const body = $(target);
  const explicitRoles = body.getAttribute('role') === 'rowgroup';
  body.replaceChildren(...data.map(values => {
    const row = make('tr', '');
    if (explicitRoles) row.setAttribute('role', 'row');
    for (const value of values) {
      const cell = make('td', '');
      if (explicitRoles) cell.setAttribute('role', 'cell');
      if (value instanceof Node) cell.append(value);
      else cell.textContent = value;
      row.append(cell);
    }
    return row;
  }));
}

export function status(id, message, error = false) {
  $(id).textContent = message;
  $(id).dataset.error = String(error);
}

export function englishName(english) {
  const name = make('span', '');
  name.lang = 'en';
  for (const { text, picked } of englishParts(english)) {
    name.append(picked ? Object.assign(make('strong', text), { className: 'name-letter' }) : text);
  }
  return name;
}

function showDefinition(name, info, english, nameNote = '', ins) {
  const instructionDialog = $('instruction-dialog');
  $('instruction-title').textContent = name;
  $('instruction-english').replaceChildren(english ? englishName(english) : '未确认英文展开');
  $('instruction-english-note').textContent = nameNote || '高亮字母组成上面的简称。';
  $('instruction-summary').textContent = info.summary;
  $('instruction-context').textContent = ins
    ? [hex(ins.address, 6), ins.operands, ins.note, ins.symbol].filter(Boolean).join(' · ') : '';
  $('instruction-context').hidden = !ins;
  $('instruction-note').textContent = ins?.form === 'AU2'
    ? 'AU2 把结果写入数据内存，并按编码更新索引。' : info.note ?? '';
  $('instruction-note').hidden = !$('instruction-note').textContent;
  $('instruction-spec').href = new URL('spec.html#spec-' + info.spec, import.meta.url);
  instructionDialog.showModal();
}

export function termButton(term) {
  const button = make('button', term);
  button.type = 'button';
  button.className = 'mnemonic term-button';
  button.setAttribute('aria-haspopup', 'dialog');
  button.addEventListener('click', () => {
    const info = termNames[term];
    showDefinition(term, info, info.english);
  });
  return button;
}

export function instructionButton(mnemonic, ins) {
  const button = make('button', mnemonic);
  button.type = 'button';
  button.className = 'mnemonic';
  button.dataset.vm = instructionSupport(mnemonic);
  button.setAttribute('aria-haspopup', 'dialog');
  button.addEventListener('click', () =>
    showDefinition(mnemonic, instructions[mnemonic], instructionNames[mnemonic], instructionNameNotes[mnemonic], ins));
  return button;
}

export function badge(kind) {
  const node = make('span', supportLabels[kind]);
  node.className = 'vm-badge';
  node.dataset.vm = kind;
  return node;
}

function coloredOperands(operands) {
  const out = document.createDocumentFragment();
  let end = 0;
  for (const match of operands.matchAll(/0x[\da-f]+|\b\d+\b|[a-z_]\w*/gi)) {
    const value = match[0];
    out.append(operands.slice(end, match.index));
    const kind = /^\d/.test(value) ? 'number' : /^(?:[xyr][01]|mr[0-2]|i[xy][0-2]|sp|ssf|pc|m[0-3]|dm|io|program)$/i.test(value)
      ? 'register' : 'label';
    out.append(Object.assign(make('span', value), { className: 'asm-' + kind }));
    end = match.index + value.length;
  }
  out.append(operands.slice(end));
  return out;
}

export function assemblyCell(ins) {
  const cell = make('span', '');
  if (!ins.mnemonic) {
    cell.append(Object.assign(make('span', ins.note), { className: 'asm-note' }));
    return cell;
  }
  const code = make('code', '');
  code.className = 'asm-code';
  const context = Number.isInteger(ins.address) ? ins : undefined;
  code.append(Object.hasOwn(instructions, ins.mnemonic) ? instructionButton(ins.mnemonic, context) : ins.mnemonic);
  if (ins.operands) code.append(' ', coloredOperands(ins.operands));
  cell.append(code);
  const support = instructionSupport(ins.mnemonic);
  if (support !== 'normal') cell.append(' ', badge(support));
  if (ins.symbol || ins.note) cell.append(Object.assign(make('span', [ins.symbol, ins.note].filter(Boolean).join(' · ')), { className: 'asm-note' }));
  return cell;
}
