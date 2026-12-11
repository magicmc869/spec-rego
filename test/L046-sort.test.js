import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

// Canonical values checked with OPA v1.23.0. Keep number spellings as JSON text.
const cases = [
  {
    name: 'sorting preserves the original array and the spellings of equal numbers',
    query: '[sort(input), input]',
    input: '[2.0,2,1,-0,0,2e0]',
    value: '[[-0,0,1,2.0,2,2e0],[2.0,2,1,-0,0,2e0]]',
  },
  {
    name: 'quicksort reorders equal numbers with distinct spellings like OPA',
    query: 'sort(input)',
    input: '[1.0,1e0,1,1.00,2,1.000,1.0000,0,1.00000,1.000000,1.0000000,1.00000000,1.000000000,1.0000000000]',
    value: '[0,1.0000,1,1.00,1.000,1.0,1e0,1.00000,1.000000,1.0000000,1.00000000,1.000000000,1.0000000000,2]',
  },
  {
    name: 'sorting a mixed set follows code point and recursive collection order',
    query: 'sort({{2}, {"b":0}, [1,0], "\u{10000}", "\uE000", {1,9}, {"a":9}, [1]})',
    value: '["\uE000","\u{10000}",[1],[1,0],{"a":9},{"b":0},[1,9],[2]]',
  },
  {
    name: 'nested object values compare as exact numbers',
    query: 'sort(input)',
    input: '[{"a":[90071992547409931234567891]},{"a":[90071992547409931234567890]}]',
    value: '[{"a":[90071992547409931234567890]},{"a":[90071992547409931234567891]}]',
  },
];

for (const { name, query, input, value } of cases) {
  test(name, () => {
    const expected = `[{"expressions":[{"text":${JSON.stringify(query)},"value":${value}}]}]`;
    assert.equal(rego({ query, input }), expected);
  });
}

test('a non-collection operand is undefined by default and an exact error in strict mode', () => {
  const spec = { query: 'sort(input, out)', input: '{"a": 1}' };
  assert.equal(rego(spec), '[]');
  assert.throws(() => rego({ ...spec, strict: true }), {
    name: 'RegoError',
    code: 'eval_type_error',
    message: 'sort: operand 1 must be one of {set, array} but got object',
  });
});
