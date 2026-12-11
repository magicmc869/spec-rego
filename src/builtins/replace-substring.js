import { builtinError, operandError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { isString } from '../core/value.js';

function replace([source, pattern, replacement], { name }) {
  const text = operandOf(name, 1, source, 'string');
  const old = operandOf(name, 2, pattern, 'string');
  const next = operandOf(name, 3, replacement, 'string');
  if (old !== '') return text.replaceAll(old, () => next);
  if (next === '') return text;
  return next + [...text].map((rune) => rune + next).join('');
}

function groupPatterns(patterns, name) {
  const byFirstUnit = new Map();
  for (const [key, value] of patterns) {
    if (!isString(key)) throw operandError(name, 1, 'non-string key found in pattern object');
    if (!isString(value)) throw operandError(name, 1, 'non-string value found in pattern object');
    if (key === '') continue;
    const first = key[0];
    if (!byFirstUnit.has(first)) byFirstUnit.set(first, []);
    byFirstUnit.get(first).push([key, value]);
  }
  return byFirstUnit;
}

function utf8Width(codePoint) {
  if (codePoint <= 0x7f) return 1;
  if (codePoint <= 0x7ff) return 2;
  return codePoint <= 0xffff ? 3 : 4;
}

function replaceMany([pattern, source], { name }) {
  const patterns = operandOf(name, 1, pattern, 'object');
  const text = operandOf(name, 2, source, 'string');
  if (patterns.size === 0) return text;

  const byFirstUnit = groupPatterns(patterns, name);
  const emptyMatch = patterns.get('') ?? '';

  const result = [];
  for (let index = 0; index < text.length;) {
    // Object iteration is in key order, which is also the match priority.
    const match = byFirstUnit.get(text[index])?.find(([key]) => text.startsWith(key, index));
    result.push(emptyMatch);
    if (match !== undefined) {
      const [key, value] = match;
      result.push(value);
      index += key.length;
    } else {
      const codePoint = text.codePointAt(index);
      const width = utf8Width(codePoint);
      // The empty key inserts between UTF-8 bytes. Each split byte then renders as U+FFFD.
      const rune = width > 1 && emptyMatch !== ''
        ? '\ufffd' + (emptyMatch + '\ufffd').repeat(width - 1)
        : String.fromCodePoint(codePoint);
      result.push(rune);
      index += codePoint > 0xffff ? 2 : 1;
    }
  }
  result.push(emptyMatch);
  return result.join('');
}

function integerOperand(name, position, operand) {
  const { text } = operandOf(name, position, operand, 'number');
  // OPA accepts up to 19 characters after the sign, including any zero fractional part.
  const match = /^(-?)(\d+)(?:\.0+)?$/.exec(text);
  if (match !== null && text.length - match[1].length <= 19) {
    const value = BigInt(match[1] + match[2]);
    if (BigInt.asIntN(64, value) === value) return value;
  }
  throw operandError(name, position, 'must be integer number but got floating-point number');
}

function substring([source, start, size], { name }) {
  const text = operandOf(name, 1, source, 'string');
  const offset = integerOperand(name, 2, start);
  const length = integerOperand(name, 3, size);
  if (offset < 0n) throw builtinError(name, 'negative offset');

  const runes = [...text];
  const end = length < 0n ? runes.length : Number(offset + length);
  return runes.slice(Number(offset), end).join('');
}

defineBuiltin('replace', { fn: replace });
defineBuiltin('strings.replace_n', { fn: replaceMany });
defineBuiltin('substring', { fn: substring });
