import { parseJSON } from '../../core/json.js';

function skipString(scanner, delimiter) {
  scanner.advance();
  while (!scanner.eof()) {
    const ch = scanner.advance();
    if (ch === delimiter) return;
    if (delimiter === '"' && ch === '\\' && !scanner.eof()) scanner.advance();
  }
  scanner.fail('non-terminated string');
}

function skipComment(scanner) {
  while (!scanner.eof() && scanner.peek() !== '\n' && scanner.peek() !== '\r') scanner.advance();
}

function readExpression(scanner) {
  const start = scanner.pos;
  let depth = 0;
  while (!scanner.eof()) {
    const ch = scanner.peek();
    if (ch === '}' && depth === 0) {
      const source = scanner.source.slice(start, scanner.pos);
      scanner.advance();
      return { source, leadingComment: source.trimStart().startsWith('#') };
    }
    if (ch === '#') skipComment(scanner);
    else if (ch === '"' || ch === '`') skipString(scanner, ch);
    else if (ch === '$' && ['"', '`'].includes(scanner.peek(1))) lexTemplate(scanner, false);
    else {
      if (ch === '{') depth++;
      if (ch === '}') depth--;
      scanner.advance();
    }
  }
  scanner.fail('expected } to end template string expression');
}

function decodeText(scanner, text, escaped) {
  if (!escaped) return text.toWellFormed();
  try {
    return parseJSON(`"${text}"`);
  } catch {
    return scanner.fail('illegal template-string part');
  }
}

function readText(scanner, delimiter) {
  const raw = delimiter === '`';
  let text = '';
  let escaped = false;
  while (!scanner.eof()) {
    const ch = scanner.peek();
    if (ch === delimiter || ch === '{') return decodeText(scanner, text, escaped);
    if (!raw && (ch === '\n' || ch === '\r' && scanner.peek(1) === '\n')) {
      scanner.fail('non-terminated string');
    }
    const start = scanner.pos;
    scanner.advance();
    if (ch === '\\' && scanner.peek() === '{') {
      // The opening brace is escaped outside the Rego expression grammar.
      text += scanner.advance();
      continue;
    }
    if (!raw && ch === '\\' && !scanner.eof()) {
      escaped = true;
      scanner.advance();
    }
    text += scanner.source.slice(start, scanner.pos);
  }
  scanner.fail('non-terminated string');
}

export function lexTemplate(scanner, nl) {
  const { pos: start, line, col } = scanner;
  scanner.advance();
  const delimiter = scanner.advance();
  const parts = [];
  for (;;) {
    const text = readText(scanner, delimiter);
    if (text !== '') parts.push(text);
    if (scanner.advance() === delimiter) break;
    parts.push(readExpression(scanner));
  }
  const end = scanner.pos;
  return {
    type: 'template', value: { parts, multiline: delimiter === '`' },
    text: scanner.source.slice(start, end), start, end, line, col, nl,
  };
}
