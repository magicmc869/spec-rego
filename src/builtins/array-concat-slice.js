// Array operations follow OPA v1.23.0 (Copyright The OPA Authors, Apache-2.0; see NOTICE.md).
import { operandError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { arrayOf } from '../core/value.js';

const CONCAT = 'array.concat';
const SLICE = 'array.slice';
const MIN_INT64 = -(2n ** 63n);
const MAX_INT64 = 2n ** 63n - 1n;
const EMPTY_ARRAY = arrayOf();

function concat([left, right]) {
  operandOf(CONCAT, 1, left, 'array');
  operandOf(CONCAT, 2, right, 'array');
  if (left.length === 0) return right;
  if (right.length === 0) return left;
  return arrayOf(left.concat(right));
}

function sliceIndex(value, position) {
  const { text } = operandOf(SLICE, position, value, 'number');
  // OPA's Atoi64 counts the decimal point and trailing zeros toward its 19-character limit.
  const match = /^(-?)([0-9]+)(\.0+)?$/.exec(text);
  if (match && text.length - match[1].length <= 19) {
    const index = BigInt(match[1] + match[2]);
    // Only indices within a JavaScript array's length survive clamping.
    if (index >= MIN_INT64 && index <= MAX_INT64) return Number(index);
  }
  throw operandError(SLICE, position, 'must be integer number but got floating-point number');
}

function slice([array, from, to]) {
  operandOf(SLICE, 1, array, 'array');
  const start = sliceIndex(from, 2);
  // OPA skips validating the stop operand when the start is past the last element.
  if (start >= array.length) return EMPTY_ARRAY;
  const stop = sliceIndex(to, 3);
  if (start <= 0 && stop >= array.length) return array;
  return arrayOf(array.slice(Math.max(0, start), Math.max(0, stop)));
}

defineBuiltin(CONCAT, { fn: concat });
defineBuiltin(SLICE, { fn: slice });
