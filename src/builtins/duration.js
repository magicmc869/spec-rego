// Copyright 2017 The OPA Authors. All rights reserved.
// Licensed under Apache-2.0 (see NOTICE.md).
// JavaScript implementation of the duration parsing behavior in OPA v1.23.0.

import { num } from '../core/number.js';
import { builtinError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { quote } from '../core/text.js';

const NAME = 'time.parse_duration_ns';
const MAX_MAGNITUDE = 1n << 63n;
const FRACTION_LIMIT = (MAX_MAGNITUDE - 1n) / 10n;
const NANOSECONDS = new Map([
  ['ns', 1n],
  ['us', 1_000n],
  ['µs', 1_000n],
  ['μs', 1_000n],
  ['ms', 1_000_000n],
  ['s', 1_000_000_000n],
  ['m', 60_000_000_000n],
  ['h', 3_600_000_000_000n],
]);
const HOURS = new Map([['d', 24], ['w', 168], ['y', 8760]]);

// Go's time package prints control and non-ASCII bytes as hex escapes.
function quoteDuration(text) {
  let quoted = '"';
  for (const character of text) {
    const code = character.codePointAt(0);
    if (code >= 128) quoted += encodeURIComponent(character).toLowerCase().replaceAll('%', '\\x');
    else if (code < 32) quoted += '\\x' + code.toString(16).padStart(2, '0');
    else {
      if (character === '"' || character === '\\') quoted += '\\';
      quoted += character;
    }
  }
  return quoted + '"';
}

function fixedHours(hours) {
  if (!Number.isFinite(hours)) return '+Inf';
  const [digits, exp] = String(hours).split('e');
  if (exp === undefined) return digits;
  const [whole, fraction = ''] = digits.split('.');
  const significant = whole + fraction;
  const decimal = whole.length + Number(exp);
  if (decimal <= 0) return '0.' + '0'.repeat(-decimal) + significant;
  if (decimal >= significant.length) return significant.padEnd(decimal, '0');
  return significant.slice(0, decimal) + '.' + significant.slice(decimal);
}

// OPA validates the extended grammar and rewrites each d/w/y segment to hours.
function rewriteExtended(text) {
  const sign = /^[+-]/.exec(text)?.[0] ?? '';
  const segment = /([0-9.]+)(ms|us|µs|ns|[a-z])/y;
  let index = sign.length;
  const rewritten = [sign];
  while (index < text.length) {
    segment.lastIndex = index;
    const match = segment.exec(text);
    if (match === null) return null;
    const [, digits, unit] = match;
    const coefficient = HOURS.get(unit);
    if (coefficient === undefined) {
      rewritten.push(digits + unit);
    } else {
      const count = Number(digits);
      if (!Number.isFinite(count)) return null;
      rewritten.push(fixedHours(count * coefficient) + 'h');
    }
    index = segment.lastIndex;
  }
  return rewritten.join('');
}

function fractionNanoseconds(digits, unit) {
  let value = 0n;
  let scale = 1;
  // Go stops accumulating digits at its integer limit, then uses float64
  // division and multiplication in this order before truncating to nanoseconds.
  for (const digit of digits) {
    if (value > FRACTION_LIMIT) break;
    const next = value * 10n + BigInt(digit);
    if (next > MAX_MAGNITUDE) break;
    value = next;
    scale *= 10;
  }
  return BigInt(Math.trunc(Number(value) * (Number(unit) / scale)));
}

function parseDuration([operand]) {
  const original = operandOf(NAME, 1, operand, 'string');
  const extended = /[dwy]/.test(original);
  const text = extended ? rewriteExtended(original) : original;
  const fail = message => builtinError(NAME, 'time: ' + message + ' ' +
    (extended ? quote(original) : quoteDuration(original)));
  const invalid = () => fail('invalid duration');

  if (text === null) throw invalid();
  const negative = text[0] === '-';
  const start = negative || text[0] === '+' ? 1 : 0;
  if (text.length === start) throw invalid();
  if (text.slice(start) === '0') return num(0n);

  const segment = /([0-9]*)(?:\.([0-9]*))?([^0-9.]*)/y;
  segment.lastIndex = start;
  let total = 0n;
  while (segment.lastIndex < text.length) {
    const [, whole, fraction = '', suffix] = segment.exec(text);
    if (whole === '' && fraction === '') throw invalid();
    const significant = whole.replace(/^0+/, '');
    if (significant.length > 19) throw invalid();
    const integer = BigInt(significant);
    if (integer > MAX_MAGNITUDE) throw invalid();
    if (suffix === '') throw fail('missing unit in duration');
    const unit = NANOSECONDS.get(suffix);
    if (unit === undefined) throw fail('unknown unit ' + quoteDuration(suffix) + ' in duration');

    const part = integer * unit + fractionNanoseconds(fraction, unit);
    if (part > MAX_MAGNITUDE) throw invalid();
    // The Go parser adds the magnitudes as uint64 before checking the limit.
    total = BigInt.asUintN(64, total + part);
    if (total > MAX_MAGNITUDE) throw invalid();
  }
  if (!negative && total === MAX_MAGNITUDE) throw invalid();
  return num(negative ? -total : total);
}

defineBuiltin(NAME, { fn: parseDuration });
