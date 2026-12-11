import { operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { arrayOf, isSet } from '../core/value.js';
import { sortArray } from './sort/array.js';

defineBuiltin('sort', {
  fn([value], { name }) {
    const collection = operandOf(name, 1, value, 'set', 'array');
    return arrayOf(isSet(collection) ? collection : sortArray(collection));
  },
});
