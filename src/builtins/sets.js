// L049-sets: `&`, `|`, intersection, union.
// Set selection and traversal follow OPA v1.23.0 (The OPA Authors, Apache-2.0, see NOTICE.md).

import { operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { EMPTY_SET, setOf } from '../core/value.js';

function intersect(left, right) {
  // The smaller set supplies the surviving values, including their number spellings.
  const [source, other] = right.size < left.size ? [right, left] : [left, right];
  return setOf(source.values().filter((value) => other.has(value)));
}

function* members(sets) {
  for (const set of sets) yield* set;
}

function binary(operation) {
  return ([left, right], { name }) => operation(
    operandOf(name, 1, left, 'set'),
    operandOf(name, 2, right, 'set'),
  );
}

function* operandSets(value, name) {
  for (const set of operandOf(name, 1, value, 'set')) {
    yield operandOf(name, 1, set, 'set');
  }
}

function intersection([value], { name }) {
  let result;
  for (const set of operandSets(value, name)) {
    result = result === undefined ? set : intersect(result, set);
  }
  return result ?? EMPTY_SET;
}

defineBuiltin('and', { fn: binary(intersect) });
defineBuiltin('or', { fn: binary((left, right) => setOf(members([left, right]))) });
defineBuiltin('intersection', { fn: intersection });
defineBuiltin('union', { fn: ([value], { name }) => setOf(members(operandSets(value, name))) });
