import { compareNumbers, num, toBigInt } from '../core/number.js';
import { operandElementError, operandError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { arrayOf, isArray, isString } from '../core/value.js';

const MIN_INT64 = num('-9223372036854775808');
const MAX_INT64 = num('9223372036854775807');

function concat([separator, collection], { name }) {
  operandOf(name, 1, separator, 'string');
  operandOf(name, 2, collection, 'set', 'array');
  const parts = isArray(collection) ? collection : collection.values();
  for (const part of parts) {
    if (!isString(part)) throw operandElementError(name, 2, collection, part, 'string');
  }
  return parts.join(separator);
}

function integerLimit(value, name) {
  operandOf(name, 3, value, 'number');
  const decimal = /^-?(\d+)(?:\.(0+))?$/.exec(value.text);
  // OPA handles decimal-point spellings only when they contain at most 18 digits.
  if (decimal === null || (decimal[2] !== undefined && decimal[1].length + decimal[2].length > 18) ||
      compareNumbers(value, MIN_INT64) < 0 || compareNumbers(value, MAX_INT64) > 0) {
    throw operandError(name, 3, 'must be integer number but got floating-point number');
  }
  return Number(toBigInt(value));
}

function split([text, separator, count], { name }) {
  operandOf(name, 1, text, 'string');
  operandOf(name, 2, separator, 'string');
  const limit = count === undefined ? undefined : integerLimit(count, name);
  if (limit === 0) return arrayOf();
  const parts = separator === '' ? [...text] : text.split(separator);
  if (limit === undefined) return arrayOf(parts);
  return arrayOf(limit < 0 ? parts.slice(limit) : parts.slice(0, limit));
}

defineBuiltin('concat', { fn: concat });
defineBuiltin('split', { fn: split });
defineBuiltin('strings.split_n', { fn: split });
