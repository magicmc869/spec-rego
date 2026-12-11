import { operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { isArray, setOf } from '../core/value.js';
import { valueStep } from '../eval/eval/lookup.js';

function objectGet([object, key, fallback], { name }) {
  let value = operandOf(name, 1, object, 'object');
  const path = isArray(key) ? key : [key];
  for (const segment of path) {
    value = valueStep(value, segment);
    if (value === undefined) return fallback;
  }
  return value;
}

function objectKeys([object], { name }) {
  return setOf(operandOf(name, 1, object, 'object').keys());
}

defineBuiltin('object.get', { fn: objectGet });
defineBuiltin('object.keys', { fn: objectKeys });
