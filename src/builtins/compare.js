import { defineBuiltin } from '../core/registry.js';
import { compare, equal } from '../core/value.js';
import { SIMPLE_BUILTINS } from '../eval/eval/builtins.js';

const comparisons = {
  equal: ([left, right]) => equal(left, right),
  neq: ([left, right]) => !equal(left, right),
  lt: ([left, right]) => compare(left, right) < 0,
  lte: ([left, right]) => compare(left, right) <= 0,
  gt: ([left, right]) => compare(left, right) > 0,
  gte: ([left, right]) => compare(left, right) >= 0,
};

for (const [name, fn] of Object.entries(comparisons)) {
  defineBuiltin(name, { fn });
  // The credited evaluator checks its bootstrap builtins before the registry.
  SIMPLE_BUILTINS.delete(name);
}
