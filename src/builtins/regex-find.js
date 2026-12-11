import { RegoError } from '../core/errors.js';
import { builtinError, operandError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { arrayOf } from '../core/value.js';
import { compileRegex } from './re2.js';

const MAX_INT64 = (1n << 63n) - 1n;
const MIN_INT64 = -(1n << 63n);

function matchLimit(name, value) {
  const { text } = operandOf(name, 3, value, 'number');
  // OPA's integer reader allows a zero fractional part within the
  // 19-character limit for the unsigned portion of the number text.
  const integer = /^(-?[0-9]+)(?:\.0+)?$/.exec(text);
  if (integer && text.length - Number(text.startsWith('-')) <= 19) {
    const count = BigInt(integer[1]);
    if (count >= MIN_INT64 && count <= MAX_INT64) return count < 0n ? Infinity : Number(count);
  }
  throw operandError(name, 3, 'must be integer number but got floating-point number');
}

function compilePattern(name, pattern) {
  try {
    return compileRegex(pattern);
  } catch (error) {
    if (!(error instanceof RegoError)) throw error;
    throw builtinError(name, error.message);
  }
}

function find(args, { name }) {
  const pattern = operandOf(name, 1, args[0], 'string');
  const subject = operandOf(name, 2, args[1], 'string').toWellFormed();
  const limit = matchLimit(name, args[2]);
  const regex = compilePattern(name, pattern);
  const submatches = name === 'regex.find_all_string_submatch_n';
  const matches = [];
  let from = 0;
  let previousEnd = -1;
  while (from <= subject.length && matches.length < limit) {
    const match = regex.exec(subject, from);
    if (match === null) break;
    const [start, end] = match.indices[0];
    const empty = start === end;
    // Go skips empty matches touching the previous match and advances by a rune.
    if (!empty || start !== previousEnd) {
      matches.push(submatches ? arrayOf(match.map((capture) => capture ?? '')) : match[0]);
    }
    previousEnd = end;
    from = end + (empty ? (subject.codePointAt(end) > 0xffff ? 2 : 1) : 0);
  }
  return arrayOf(matches);
}

defineBuiltin('regex.find_n', { fn: find });
defineBuiltin('regex.find_all_string_submatch_n', { fn: find });
