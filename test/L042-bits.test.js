import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

// Exact result and error texts from the OPA v1.23.0 CLI.
const values = [
  ['xor preserves the sign above a machine word', 'bits.xor(-18446744073709551619, 18446744073709551616)', '-3'],
  ['complement accepts exact decimal exponent forms', 'bits.negate(input)', '18446744073709551616',
    '-184467440737095516170.0e-1'],
  ['or preserves a large operand and treats signed zero as zero', 'bits.or(input, -0.000e+50)',
    '31415926535897932384626433832795028841971', '31415926535897932384626433832795028841971'],
  ['left shift reduces the count modulo 2^64', 'bits.lsh(-3, 18446744073709551619)', '-24'],
  ['left shift of zero works at the largest uint64 count', 'bits.lsh(0, 18446744073709551615)', '0'],
  ['right shift reduces the count and extends the sign',
    '[bits.rsh(-13, 18446744073709551618.0), bits.rsh(-13, 18446744073709551615), bits.rsh(13, 18446744073709551615)]',
    '[-4,-1,0]'],
  ['a shift count needs at least 64 trailing decimal zeroes to take the shortcut',
    '[bits.rsh(-7, 1e63), bits.rsh(-7, 1e64), bits.lsh(42, 5e2000)]', '[-1,-7,42]'],
  ['a shift result beyond 100,000 decimal digits can be shifted back', 'bits.rsh(bits.lsh(-1, 332193), 332193)', '-1'],
];

for (const [name, query, value, input] of values) {
  test(name, () => {
    assert.equal(rego({ query, input, strict: true }),
      `[{"expressions":[{"text":${JSON.stringify(query)},"value":${value}}]}]`);
  });
}

test('and binds an exact integer supplied in exponent notation', () => {
  const query = 'bits.and(-1, input, out)';
  assert.equal(rego({ query, input: '184467440737095516170e-1', strict: true }),
    '[{"bindings":{"out":18446744073709551617},"expressions":[{"text":"bits.and(-1, input, out)","value":true}]}]');
});

const errors = [
  ['bits.lsh(input.a, input.b)', '{"a":1.00000000000000000000000000001,"b":-3}',
    'bits.lsh: operand 1 must be integer number but got floating-point number'],
  ['bits.rsh(0, input)', '-18446744073709551616',
    'bits.rsh: operand 2 must be an unsigned integer number but got a negative integer'],
  ['bits.xor(0, input)', '[]', 'bits.xor: operand 2 must be integer but got array'],
];

for (const [query, input, message] of errors) {
  test(message, () => {
    assert.throws(() => rego({ query, input, strict: true }), { code: 'eval_type_error', message });
  });
}

test('a negative shift count is undefined in nonstrict mode', () => {
  assert.equal(rego({ query: 'bits.rsh(0, input)', input: '-18446744073709551616' }), '[]');
});

test('a missing operand skips integer validation in strict mode', () => {
  assert.equal(rego({ query: 'bits.and(input.missing, -1.5)', input: '{}', strict: true }), '[]');
});
