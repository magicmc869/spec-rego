import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

// Expected results verified against OPA v1.23.0.
const valueCases = [
  ['counts combining marks, emoji sequences and NUL', 'count(input)', 8, JSON.stringify('a\u0301👩‍🚀🇨🇦\0')],
  ['counts a replacement character and a surrogate pair', 'count(input)', 2, '"\\ud800\\ud83d\\ude00"'],
  ['counts distinct set members by Rego equality', 'count({1, 1.0, [1], [1.0], {"x": 2}})', 3],
  ['counts distinct non-string object keys', 'count({[1]: "a", [1.0]: "a", false: "b", null: "c"})', 3],
];

for (const [name, query, value, input] of valueCases) {
  test(name, () => {
    const expected = [{ expressions: [{ text: query, value }] }];
    assert.equal(rego({ query, input, strict: true }), JSON.stringify(expected));
  });
}

const iteration = 'count(input[i], n)';

test('binds each count, including zero, while iterating over collections', () => {
  const input = '[[],["",[]],"😀",{"only":[1,2,3]}]';
  const expressions = [{ text: iteration, value: true }];
  const expected = [0, 2, 1, 1].map((n, i) => ({ bindings: { i, n }, expressions }));
  assert.equal(rego({ query: iteration, input, strict: true }), JSON.stringify(expected));
});

test('reports a strict operand error even when other branches succeed', () => {
  assert.throws(() => rego({ query: iteration, input: '[[],null,"😀"]', strict: true }), {
    code: 'eval_type_error',
    message: 'count: operand 1 must be one of {array, object, set, string} but got null',
  });
});

test('skips the invalid branch in non-strict mode', () => {
  const expressions = [{ text: iteration, value: true }];
  const expected = [
    { bindings: { i: 0, n: 0 }, expressions },
    { bindings: { i: 2, n: 1 }, expressions },
  ];
  assert.equal(rego({ query: iteration, input: '[[],null,"😀"]' }), JSON.stringify(expected));
});

test('leaves a missing operand undefined in strict mode', () => {
  assert.equal(rego({ query: 'count(input.missing)', input: '{}', strict: true }), '[]');
});

test('filters out a nonmatching output', () => {
  assert.equal(rego({ query: 'count(set(), 1)' }), '[]');
});

test('rejects nonnumeric output literals before evaluating the input', () => {
  for (const output of ['"0"', 'null', 'false', '[]', '{}', 'set()']) {
    assert.throws(() => rego({ query: `count(input, ${output})`, strict: true }), {
      code: 'rego_type_error',
      message: 'count: invalid argument(s)',
    });
  }
});
