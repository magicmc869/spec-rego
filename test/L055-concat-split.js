import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

test('strings.split_n accepts signed 64-bit limits and short integral decimals', () => {
  const cases = [
    ['9223372036854775807', ['a', 'b', 'c']],
    ['-9223372036854775808', ['a', 'b', 'c']],
    ['-2.00000000000000000', ['b', 'c']],
  ];
  for (const [limit, expected] of cases) {
    const query = `strings.split_n("a.b.c", ".", ${limit}, x)`;
    const [row] = JSON.parse(rego({ query, strict: true }));
    assert.deepEqual(row.bindings.x, expected, limit);
  }
});

test('strings.split_n reports OPA integer operand errors for unsupported spellings', () => {
  const limits = [
    '9223372036854775808',
    '-9223372036854775809',
    '9223372036854775807.0',
    '2.000000000000000000',
    '2.0000000000000001',
    '2e0',
  ];
  for (const limit of limits) {
    const query = `strings.split_n("a.b.c", ".", ${limit}, x)`;
    assert.throws(() => rego({ query, strict: true }), {
      code: 'eval_type_error',
      message: 'strings.split_n: operand 3 must be integer number but got floating-point number',
    }, limit);
  }
});
