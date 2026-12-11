// L067-json-unmarshal
import { parseJSON } from '../core/json.js';
import { builtinError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { JSONScanner, JSONScanError } from './json-unmarshal/scan.js';
import { checkNumbers } from './json-unmarshal/numbers.js';

function nextToken(scanner) {
  scanner.space();
  const start = scanner.offset;
  const ch = scanner.char;
  if (ch === undefined || ch === '[' || ch === '{') return ch;
  scanner.scalar();
  const token = scanner.text.slice(start, scanner.offset);
  if (token === 'null') return undefined;
  if (token === 'true' || token === 'false') return `%!s(bool=${token})`;
  return ch === '"' ? parseJSON(token) : token;
}

/** Decode JSON text as a Rego value, using the calling builtin's name in any error. */
export function unmarshal(name, text) {
  const scanner = new JSONScanner(text.toWellFormed());
  scanner.space();
  if (scanner.char === undefined) throw builtinError(name, 'EOF');
  try {
    scanner.value();
    const end = scanner.offset;
    const extra = nextToken(scanner);
    if (extra !== undefined) throw new JSONScanError(`error: invalid character '${extra}' after top-level value`);
    const value = parseJSON(scanner.text.slice(0, end));
    checkNumbers(value);
    return value;
  } catch (err) {
    if (err instanceof JSONScanError) throw builtinError(name, err.message);
    throw err;
  }
}

function isValid(text) {
  if (typeof text !== 'string') return false;
  const scanner = new JSONScanner(text);
  try {
    scanner.value();
    scanner.space();
    return scanner.char === undefined;
  } catch (err) {
    if (err instanceof JSONScanError) return false;
    throw err;
  }
}

defineBuiltin('json.unmarshal', {
  fn: ([arg], { name }) => unmarshal(name, operandOf(name, 1, arg, 'string')),
});
defineBuiltin('json.is_valid', { fn: ([arg]) => isValid(arg) });
