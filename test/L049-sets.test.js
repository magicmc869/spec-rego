import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';
import { parseExact, resultSetText } from '../tools/canon.mjs';

// Captured from OPA v1.23.0. JSON text preserves the spelling of equivalent numbers.
const resultCases = [
  ['[{1.0, 2} & {1}, {1.0} & {1, 2}, {1.0} & {1}]', '[[1],[1.0],[1.0]]'],
  ['[{1.0} | {1, 2}, {1} | {1.0, 2}]', '[[1.0,2],[1,2]]'],
  [
    '[intersection({{1.0, 2}, {1, 3}, {1e0, 4}}), union({{1.0, 3}, {1, 2}, {1e0, 4}})]',
    '[[1.0],[1,2,3,4]]',
  ],
  [
    '[intersection({{1.0, 2}, {1}}), intersection({set(), {1}}), union({set(), {1.0}})]',
    '[[1],[],[1.0]]',
  ],
  [
    '[union({{{"a": [1.0]}, [2.00], {3.0}}, {{"a": [1]}, [2], {3}, null}}), ' +
      'intersection({{{"a": [1.0]}, [2.00], {3.0}}, {{"a": [1]}, [2], {3}, null}})]',
    '[[null,[2],{"a":[1]},[3]],[[2.00],{"a":[1.0]},[3.0]]]',
  ],
  [
    '[{9007199254740993, 9007199254740992} & {9007199254740993.0}, ' +
      '{9007199254740993.0} | {9007199254740992, 9007199254740993}]',
    '[[9007199254740993.0],[9007199254740992,9007199254740993.0]]',
  ],
];

for (const [query, expected] of resultCases) {
  test(query, () => {
    const expressions = [{ text: query, value: parseExact(expected) }];
    assert.equal(rego({ query }), resultSetText([{ expressions }]));
  });
}

const errorCases = [
  ['intersection({set(), input})', '[]', 'intersection: operand 1 must be set but got array'],
  ['union({input[0], input[1], set()})', '[[],true]', 'union: operand 1 must be set but got boolean'],
  ['set() & input', '[]', 'and: operand 2 must be set but got array'],
  ['input[0] | input[1]', '[[],true]', 'or: operand 1 must be set but got array'],
];

for (const [query, input, message] of errorCases) {
  test(`${query} reports an operand error in strict mode`, () => {
    assert.throws(() => rego({ query, input, strict: true }), {
      name: 'RegoError', code: 'eval_type_error', message,
    });
  });

  test(`${query} is undefined in non-strict mode`, () => {
    assert.equal(rego({ query, input }), '[]');
  });
}

test('union binds an output argument with deduplicated input-derived sets', () => {
  const query = 'union({{input[0]}, {input[1]}}, out)';
  const expressions = [{ text: query, value: true }];
  assert.equal(rego({ query, input: '[1,1.0]' }), resultSetText([{ bindings: { out: [1] }, expressions }]));
});
