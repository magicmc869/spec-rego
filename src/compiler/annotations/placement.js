import { tokenize } from '../../lexer/lexer.js';

export const isMarker = ({ text, col }) => col === 1 && /^#\s*METADATA/.test(text);

export function blocks(comments) {
  const found = [];
  for (let i = 0; i < comments.length; i += 1) {
    const marker = comments[i];
    if (!isMarker(marker)) continue;
    const lines = [];
    while (i + 1 < comments.length) {
      const next = comments[i + 1];
      if (next.line !== marker.line + lines.length + 1 || next.col !== 1 || isMarker(next)) break;
      lines.push(next.text.slice(1).replace(/^ /, ''));
      i += 1;
    }
    found.push({ line: marker.line, lines });
  }
  return found;
}

function leadingLine(mod) {
  // With no rule location or internal comments, the AST retains only the
  // leading comment rows from which to infer where the package begins.
  let line = 1;
  const occupied = new Set(mod.comments.filter((comment) => comment.col === 1).map((comment) => comment.line));
  while (occupied.has(line)) line += 1;
  return line;
}

function commentOffset(all, relative) {
  if (relative.length === 0) return undefined;
  for (let i = 0; i + relative.length <= all.length; i += 1) {
    const offset = all[i].line - relative[0].line;
    if (offset < 0) continue;
    if (relative.every((comment, j) =>
      comment.text === all[i + j].text && comment.line + offset === all[i + j].line)) return offset;
  }
  return undefined;
}

export function statements(mod) {
  const { tokens, comments } = tokenize(mod.text);
  const firstRule = mod.rules[0];
  const start = firstRule && tokens.find((token) =>
    token.start >= mod.package.text.length && mod.text.startsWith(firstRule.text, token.start));
  const offset = start ? firstRule.line - start.line : (commentOffset(mod.comments, comments) ?? leadingLine(mod) - 1);
  const found = [{ target: mod.package, kind: 'package', line: offset + 1 }];
  let index = 0;
  for (const item of mod.imports) {
    while (index < tokens.length) {
      const token = tokens[index++];
      if (token.value === 'import' && mod.text.startsWith(item.text, token.start)) {
        found.push({ target: item, kind: 'import', line: token.line + offset });
        break;
      }
    }
  }
  for (const rule of mod.rules) found.push({ target: rule, kind: 'rule', line: rule.line });
  return found.sort((a, b) => a.line - b.line);
}

export function annotationPath(mod, statement) {
  const path = mod.package.path.map((part) => part.value);
  if (statement.kind === 'rule') {
    const { ref } = statement.target;
    path.push(ref.head.name);
    for (const part of ref.path) {
      if (part.kind !== 'Scalar') break;
      path.push(part.value);
    }
  }
  return Object.freeze(path);
}
