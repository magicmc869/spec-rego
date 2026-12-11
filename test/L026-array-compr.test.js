import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';
import { parseExact, resultSetText } from '../tools/canon.mjs';

// Expected values captured from OPA v1.23.0. Keep exact numeric text in the fixtures.
const valueCases = [
  {
    name: 'keeps every head result in body solution order',
    query: '[input.y[_] | input.x[_]]',
    input: '{"x":[true,0,false],"y":["a","b"]}',
    expected: '["a","b","a","b"]',
  },
  {
    name: 'keeps false and null values and skips undefined heads',
    query: '[row.x | row := input[_]]',
    input: '[{},{"x":false},{"x":null},{"x":1.00}]',
    expected: '[false,null,1.00]',
  },
  {
    name: 'preserves array traversal and object key order across backtracking',
    query: '[[x,y] | x := input.x[_]; y := input.y[_]]',
    input: '{"x":[2,1,2],"y":{"z":0,"h":1}}',
    expected: '[[2,1],[2,0],[1,1],[1,0],[2,1],[2,0]]',
  },
  {
    name: 'recomputes nested comprehensions for each captured row',
    query: '[[row.name,[row.values[_] | true]] | row := input[_]]',
    input: '[{"name":"a","values":[2,1,2]},{"name":"b","values":[]}]',
    expected: '[["a",[2,1,2]],["b",[]]]',
  },
  {
    name: 'produces an empty array when the body has no solutions',
    query: '[1 | input[_]]',
    input: '[false]',
    expected: '[]',
  },
  {
    name: 'supports indexing the completed array',
    query: '[x | x := input[_]; x > 1][1]',
    input: '[2,0,4]',
    expected: '4',
  },
  {
    name: 'starts the body after a comment and preserves the expression text',
    query: '[false | # comment\n true\n]',
    expected: '[false]',
  },
  {
    name: 'matches repeated variables in composite set indices',
    query: '[x | {[1, 1], [2, 3], [4, 4]}[[x, x]]]',
    expected: '[1,4]',
  },
  {
    name: 'binds a value from a nested object index',
    query: '[x | {{"k": {"v": 2}}, {"k": {"v": 1}}, {"other": {"v": 0}}}[{"k": {"v": x}}]]',
    expected: '[1,2]',
  },
  {
    name: 'keeps a body solution when the negated expression has no solution',
    query: '[1 | not false]',
    expected: '[1]',
  },
];

for (const { name, query, input, expected } of valueCases) {
  test(name, () => {
    const rows = [{ expressions: [{ text: query, value: parseExact(expected) }] }];
    assert.equal(rego({ query, input }), resultSetText(rows));
  });
}

test('keeps head iteration bindings inside the comprehension', () => {
  const expressions = [
    { text: '[input.values[i] | true]', value: [false, null] },
    { text: 'i := "outer"', value: true },
  ];
  const query = expressions.map(({ text }) => text).join('; ');
  const expected = resultSetText([{ bindings: { i: 'outer' }, expressions }]);
  assert.equal(rego({ query, input: '{"values":[false,null]}' }), expected);
});

test('keeps a shadowing assignment local to the comprehension', () => {
  const expressions = [
    { text: 'x := "outer"', value: true },
    { text: '[x | x := false]', value: [false] },
    { text: 'x', value: 'outer' },
  ];
  const query = expressions.map(({ text }) => text).join('; ');
  const expected = resultSetText([{ bindings: { x: 'outer' }, expressions }]);
  assert.equal(rego({ query }), expected);
});

test('matches the whole array and preserves exact number spelling', () => {
  const query = '[x | x := input[_]; true] = [a,b]';
  const bindings = parseExact('{"a":1.0,"b":1e0}');
  const expected = resultSetText([{ bindings, expressions: [{ text: query, value: true }] }]);
  assert.equal(rego({ query, input: '[1.0,1e0]' }), expected);
});

test('propagates rule conflict details from the body', () => {
  const query = '[x | x := data.fixture.p]';
  const modules = ['package fixture\np := 1\np := 2'];
  assert.throws(() => rego({ query, modules }), {
    name: 'RegoError',
    code: 'eval_conflict_error',
    message: 'rule data.fixture.p produced conflicting values:\n  1 at module-0.rego:2\n  2 at module-0.rego:3',
  });
});

for (const query of ['[1 | ]', '[1 | true;]']) {
  test(`rejects malformed comprehension ${query}`, () => {
    assert.throws(() => rego({ query }), { name: 'RegoError', code: 'rego_parse_error' });
  });
}
