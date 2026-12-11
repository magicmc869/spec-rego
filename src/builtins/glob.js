import { operandElementError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { matchGlob } from './glob/pattern.js';

const MATCH = 'glob.match';
const QUOTE = 'glob.quote_meta';

function delimitersOf(value) {
  operandOf(MATCH, 2, value, 'array', 'null');
  if (value === null) return new Set();
  if (value.length === 0) return new Set(['.']);
  const delimiters = new Set();
  for (const item of value) {
    if (typeof item !== 'string') throw operandElementError(MATCH, 2, value, item, 'string');
    if ([...item].length !== 1) throw operandElementError(MATCH, 2, value, item, 'rune');
    delimiters.add(item);
  }
  return delimiters;
}

function match([patternValue, delimitersValue, subjectValue]) {
  const pattern = operandOf(MATCH, 1, patternValue, 'string');
  const delimiters = delimitersOf(delimitersValue);
  const subject = operandOf(MATCH, 3, subjectValue, 'string');
  return matchGlob(pattern, delimiters, subject);
}

function quoteMeta([value]) {
  return operandOf(QUOTE, 1, value, 'string').replace(/[?*\\[\]{}]/g, '\\$&');
}

defineBuiltin(MATCH, { fn: match });
defineBuiltin(QUOTE, { fn: quoteMeta });
