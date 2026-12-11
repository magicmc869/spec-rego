import { operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { arrayOf } from '../core/value.js';

defineBuiltin('array.reverse', {
  fn([value], { name }) {
    const array = operandOf(name, 1, value, 'array');
    return arrayOf(array.toReversed());
  },
});

defineBuiltin('array.flatten', {
  fn([value], { name }) {
    const array = operandOf(name, 1, value, 'array');
    return arrayOf(array.flat(1));
  },
});
