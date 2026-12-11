import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

// Expected number spellings and errors come from the OPA v1.23.0 CLI.
const values = [
  ['empty identities and collection multiplicity',
    '[sum([]), product(set()), sum([2, 2, 3]), product({2, 2, 3})]', '[0,1,7,6]'],
  ['integers beyond machine precision, including decimal and exponent forms',
    '[sum([9223372036854775807, 1]), product([1e21, 18446744073709551617.00])]',
    '[9223372036854775808,18446744073709551617000000000000000000000]'],
  ['fractional sum rounds in array order or sorted set order',
    '[sum([1e30, 1, -1e30, 0.5]), sum([1e30, -1e30, 1, 0.5]), sum({1e30, -1e30, 1, 0.5})]',
    '[0.5,1.5,0]'],
  ['fractional product uses a 53-bit accumulator and preserves signed zero',
    '[product([0.1, 0.2, 50]), product([-1.1, 1.1]), product([0, -0.25])]', '[1,-1.2100000000000002,-0]'],
  ['product retains wide exponents and rounds operands first at 64 bits',
    '[product([1e-200, 1e-200, 1e200]), product([1.00000000000000011103, 0.5])]', '[1e-200,0.5]'],
];

for (const [name, query, value] of values) {
  test(name, () => {
    assert.equal(rego({ query }), `[{"expressions":[{"text":${JSON.stringify(query)},"value":${value}}]}]`);
  });
}

test('binds an output variable and matches a ground output argument', () => {
  assert.equal(rego({ query: 'product(input, out); sum(input, 5)', input: '[2, 3]' }),
    '[{"bindings":{"out":6},"expressions":[{"text":"product(input, out)","value":true},' +
    '{"text":"sum(input, 5)","value":true}]}]');
});

const errors = [
  ['sum({input[0], input[1], 0})', '["bad",null]',
    'sum: operand 1 must be set of numbers but got set containing null'],
  ['product(input, out)', '[0,"bad",null]',
    'product: operand 1 must be array of numbers but got array containing string'],
  ['sum(input, out)', '{}', 'sum: operand 1 must be one of {set, array} but got object'],
];

for (const [query, input, message] of errors) {
  test(message, () => {
    assert.throws(() => rego({ query, input, strict: true }), { code: 'eval_type_error', message });
  });
}

test('a non-strict product still validates members after zero', () => {
  assert.equal(rego({ query: 'product(input, out)', input: '[0,"bad",null]' }), '[]');
});

test('a missing operand is undefined in strict mode', () => {
  assert.equal(rego({ query: 'product(input.missing, out)', input: '{}', strict: true }), '[]');
});
