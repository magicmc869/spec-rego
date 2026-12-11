import { operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { intersect } from './regex-globs/intersect.js';
import { parseGlob } from './regex-globs/parse.js';

const name = 'regex.globs_match';

function globsMatch([left, right]) {
  const first = operandOf(name, 1, left, 'string');
  const second = operandOf(name, 2, right, 'string');
  return intersect(parseGlob(first, name), parseGlob(second, name));
}

defineBuiltin(name, { fn: globsMatch });
