import { operandElementError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { EMPTY_OBJECT, equal, isObject, keyOf, objectOf } from '../core/value.js';

// Binary union preserves the left key's spelling. Variadic union uses the latest key.
function merge(left, right, useRightKey) {
  if (left.size === 0) return right;
  if (right.size === 0) return left;

  const entries = new Map();
  for (const [key, value] of left) entries.set(keyOf(key), [key, value]);
  for (const [key, value] of right) {
    const id = keyOf(key);
    const previous = entries.get(id);
    const previousValue = previous?.[1];
    const merged = isObject(previousValue) && isObject(value)
      ? merge(previousValue, value, useRightKey)
      : value;
    entries.set(id, [useRightKey || previous === undefined ? key : previous[0], merged]);
  }
  return objectOf(entries.values());
}

function union([a, b], { name }) {
  const left = operandOf(name, 1, a, 'object');
  const right = operandOf(name, 2, b, 'object');
  // OPA returns the left object verbatim when the two operands are equal.
  return equal(left, right) ? left : merge(left, right, false);
}

function unionN([value], { name }) {
  const objects = operandOf(name, 1, value, 'array');
  let result = EMPTY_OBJECT;
  for (const object of objects) {
    if (!isObject(object)) throw operandElementError(name, 1, objects, object, 'object');
    result = merge(result, object, true);
  }
  return result;
}

defineBuiltin('object.union', { fn: union });
defineBuiltin('object.union_n', { fn: unionN });
