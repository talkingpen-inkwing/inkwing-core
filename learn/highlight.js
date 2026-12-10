const tokens = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"[^"\n]*(?:"|(?=\n|$))|'[^'\n]*(?:'|(?=\n|$))|0[xX][\da-fA-F]+|\d+|[A-Za-z_]\w*|===|!==|<=|>=|<<|>>|&&|\|\||[=+\-~!&|^<>]/g;
const keywords = new Set(['function', 'let', 'const', 'return', 'if', 'else', 'while', 'export', 'import', 'from', 'as']);
const types = new Set(['u16', 'u32', 'bool', 'void']);

export function highlight(source, output) {
  const fragment = document.createDocumentFragment();
  let end = 0;
  for (const match of source.matchAll(tokens)) {
    const [token] = match;
    if (match.index > end) fragment.append(source.slice(end, match.index));
    const kind = token.startsWith('//') || token.startsWith('/*') ? 'comment'
      : token[0] === '"' || token[0] === "'" ? 'string'
      : keywords.has(token) ? 'keyword'
      : types.has(token) ? 'type'
      : /^\d|^(true|false)$/.test(token) ? 'literal'
      : /^[A-Za-z_]/.test(token) ? (/^\s*\(/.test(source.slice(match.index + token.length)) ? 'function' : '')
      : 'operator';
    if (kind) {
      const span = document.createElement('span');
      span.className = 'syntax-' + kind;
      span.textContent = token;
      fragment.append(span);
    } else fragment.append(token);
    end = match.index + token.length;
  }
  fragment.append(source.slice(end));
  output.replaceChildren(fragment);
}

export function highlightedEditor(input, output) {
  function syncScroll() {
    output.scrollTop = input.scrollTop;
    output.scrollLeft = input.scrollLeft;
  }
  function update() {
    // A final invisible line keeps the native textarea's trailing newline visible.
    highlight(input.value + '\n', output);
    syncScroll();
  }
  input.addEventListener('input', update);
  input.addEventListener('scroll', syncScroll);
  return update;
}
