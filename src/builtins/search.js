// L059-search: contains, indexof, indexof_n, strings.count.

import { num } from '../core/number.js';
import { builtinError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { arrayOf } from '../core/value.js';

function defineSearch(name, search) {
  defineBuiltin(name, {
    fn: ([text, needle]) => search(operandOf(name, 1, text, 'string'), operandOf(name, 2, needle, 'string')),
  });
}

function codePointCount(text, start, end) {
  let count = 0;
  for (let offset = start; offset < end; count += 1) {
    offset += text.codePointAt(offset) > 0xffff ? 2 : 1;
  }
  return count;
}

defineSearch('contains', (text, needle) => text.includes(needle));

defineSearch('indexof', (text, needle) => {
  if (needle === '') throw builtinError('indexof', 'empty search character');
  const offset = text.indexOf(needle);
  return num(offset === -1 ? -1 : codePointCount(text, 0, offset));
});

defineSearch('indexof_n', (text, needle) => {
  if (needle === '') throw builtinError('indexof_n', 'empty search character');
  const indices = [];
  let previousOffset = 0;
  let index = 0;
  for (let offset = text.indexOf(needle); offset !== -1; offset = text.indexOf(needle, offset + 1)) {
    // Count only the code points between successive matches, including overlapping ones.
    index += codePointCount(text, previousOffset, offset);
    indices.push(num(index));
    previousOffset = offset;
  }
  return arrayOf(indices);
});

defineSearch('strings.count', (text, needle) => {
  if (needle === '') return num(codePointCount(text, 0, text.length) + 1);
  let count = 0;
  for (let offset = text.indexOf(needle); offset !== -1; offset = text.indexOf(needle, offset + needle.length)) {
    count += 1;
  }
  return num(count);
});
