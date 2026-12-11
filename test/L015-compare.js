import assert from 'node:assert/strict';
import test from 'node:test';
import { num } from '../src/core/number.js';
import { builtinOf } from '../src/core/registry.js';
import { arrayOf, objectOf, setOf } from '../src/core/value.js';
import { rego } from '../src/index.js';

// Expected results verified against OPA v1.23.0 with strict builtin errors enabled.
const documentCases = [
  ['nested exact integers', 'input.a < input.b',
    '{"a":{"k":[90071992547409931234567890]},"b":{"k":[90071992547409931234567891]}}'],
  ['equivalent decimal spellings in objects', 'lte(input.a, input.b, out)',
    '{"a":[{"z":-0e9,"a":12.3000}],"b":[{"a":123e-1,"z":0}]}', { out: true }],
  ['supplementary-plane object key', 'input.a > input.b',
    '{"a":{"\u{10000}":0},"b":{"\uE000":99}}'],
];

for (const [name, query, input, bindings] of documentCases) {
  test(name, () => {
    const expected = [{ bindings, expressions: [{ text: query, value: true }] }];
    assert.equal(rego({ query, input, strict: true }), JSON.stringify(expected));
  });
}

test('explicit false output survives reference iteration', () => {
  const comparison = 'gt(input.values[i], input.limit, out)';
  const filter = 'out == false';
  const input = '{"values":[-1,0,1],"limit":0}';
  const expressions = [comparison, filter].map((text) => ({ text, value: true }));
  const expected = [0, 1].map((i) => ({ bindings: { i, out: false }, expressions }));
  assert.equal(rego({ query: `${comparison}; ${filter}`, input, strict: true }), JSON.stringify(expected));
});

test('missing operand leaves inequality undefined', () => {
  assert.equal(rego({ query: 'neq(input.a, input.missing, out)', input: '{"a":null}', strict: true }), '[]');
});

test('rule bodies can compare collections and bind a false output', () => {
  const modules = [`package compare_test
answer := out if {
  [1] < [1, 0]
  gte({"a": 1}, {"a": 2}, out)
}`];
  const query = 'data.compare_test.answer';
  const expected = [{ expressions: [{ text: query, value: false }] }];
  assert.equal(rego({ modules, query, strict: true }), JSON.stringify(expected));
});

test('set literals keep composite members during comparison', () => {
  const query = '{[1.0], {"a": 2}} > {[1]}';
  const expected = [{ expressions: [{ text: query, value: true }] }];
  assert.equal(rego({ query, strict: true }), JSON.stringify(expected));
});

test('sets compare equal across insertion order and number spelling', () => {
  const left = setOf([num('1.0'), arrayOf([false]), objectOf([['x', num('2')]])]);
  const right = setOf([objectOf([['x', num('2.0')]]), num('1e0'), arrayOf([false])]);
  assert.equal(builtinOf('equal').fn([left, right]), true);
});

test('sets compare their sorted elements before their size', () => {
  assert.equal(builtinOf('gt').fn([setOf([num('2')]), setOf([num('1'), num('9')])]), true);
});

test('empty sets sort after empty objects', () => {
  assert.equal(builtinOf('gt').fn([setOf(), objectOf()]), true);
});

test('object keys can contain equal numbers with different spellings', () => {
  const left = objectOf([[arrayOf([num('1.00')]), objectOf([['x', num('2')]])]]);
  const right = objectOf([[arrayOf([num('1')]), objectOf([['x', num('2.0')]])]]);
  assert.equal(builtinOf('equal').fn([left, right]), true);
});
