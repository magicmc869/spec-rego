// L057-trim: cutset, affix, and whitespace trimming.

import { operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';

function defineStringPair(name, trim) {
  defineBuiltin(name, {
    fn: ([value, pattern]) => trim(operandOf(name, 1, value, 'string'), operandOf(name, 2, pattern, 'string')),
  });
}

function trimEdges(value, shouldTrim, left, right) {
  let start = 0;
  let end = value.length;

  if (left) {
    for (const rune of value) {
      if (!shouldTrim(rune)) break;
      start += rune.length;
    }
  }
  if (right) {
    while (end > start) {
      // Go trims runes. A supplementary code point spans two UTF-16 code units.
      const width = end - start >= 2 && value.codePointAt(end - 2) > 0xffff ? 2 : 1;
      if (!shouldTrim(value.slice(end - width, end))) break;
      end -= width;
    }
  }
  return value.slice(start, end);
}

function trimCutset(value, pattern, left, right) {
  if (pattern === '') return value;
  const cutset = new Set(pattern);
  return trimEdges(value, (rune) => cutset.has(rune), left, right);
}

defineStringPair('trim', (value, cutset) => trimCutset(value, cutset, true, true));
defineStringPair('trim_left', (value, cutset) => trimCutset(value, cutset, true, false));
defineStringPair('trim_right', (value, cutset) => trimCutset(value, cutset, false, true));
defineStringPair('trim_prefix', (value, prefix) => value.startsWith(prefix) ? value.slice(prefix.length) : value);
defineStringPair('trim_suffix', (value, suffix) => value.endsWith(suffix) ? value.slice(0, value.length - suffix.length) : value);

defineBuiltin('trim_space', {
  // Go's unicode.IsSpace follows White_Space, which includes U+0085 and excludes U+FEFF.
  fn: ([value]) => trimEdges(operandOf('trim_space', 1, value, 'string'), (rune) => /\p{White_Space}/u.test(rune), true, true),
});
