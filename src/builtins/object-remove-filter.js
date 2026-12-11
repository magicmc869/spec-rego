import { operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { isArray, objectOf, setOf } from '../core/value.js';

function selectKeys([value, selector], { name }, keepMatches) {
  const object = operandOf(name, 1, value, 'object');
  const keys = operandOf(name, 2, selector, 'object', 'set', 'array');
  // Objects and sets already provide membership by Rego value.
  const membership = isArray(keys) ? setOf(keys) : keys;
  return objectOf(object.entries().filter(([key]) => membership.has(key) === keepMatches));
}

defineBuiltin('object.remove', { fn: (args, ctx) => selectKeys(args, ctx, false) });
defineBuiltin('object.filter', { fn: (args, ctx) => selectKeys(args, ctx, true) });
