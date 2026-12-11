import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';
import { parseExact, resultSetText } from '../tools/canon.mjs';

const partialObject = [`package p
values[k] := 0 if { k := "ok" }
values[k] := 1 if { k := "bad" }
values[k] := 2 if { k := "bad" }`];

// Expected rows and errors captured from OPA v1.23.0.
const singleExpressions = [
  [
    { query: '{input.rows[i][j] | input.keep[i]}',
      input: '{"rows":[[1.0,1,false],["skip"],[null]],"keep":[true,false,true]}' },
    '[null,false,1.0]',
  ],
  [
    { query: '{{x | x := row[_]} | row := input[_]}', input: '[[1e0,false],[false,1.0],[null],[]]' },
    '[[],[null],[false,1e0]]',
  ],
  [{ query: '{0 | true\n# second literal\nfalse}' }, '[]'],
  [
    { query: '{input[i].v | i := [0,1,2][_] }', input: '[{"v":false},{},{"v":null}]' },
    '[null,false]',
  ],
  [{ query: '{data.p.values[k] | k := input[_]}', input: '["ok"]', modules: partialObject }, '[0]'],
];

for (const [spec, value] of singleExpressions) {
  test(spec.query, () => {
    const rows = [{ expressions: [{ text: spec.query, value: parseExact(value) }] }];
    assert.equal(rego(spec), resultSetText(rows));
  });
}

test('collects every head binding separately for each outer row', () => {
  const spec = { query: 'row := input[r]; s := {row[k] | true}; [r,s]', input: '[[2,1,2],[3],[]]' };
  const rows = [[0, [2, 1, 2], [1, 2]], [1, [3], [3]], [2, [], []]].map(([r, row, s]) => ({
    bindings: { r, row, s },
    expressions: [
      { text: 'row := input[r]', value: true },
      { text: 's := {row[k] | true}', value: true },
      { text: '[r,s]', value: [r, s] },
    ],
  }));
  assert.equal(rego(spec), resultSetText(parseExact(JSON.stringify(rows))));
});

test('a shadowing assignment sees the outer binding in its initializer', () => {
  const expr = '[{x | x := [x, false][_] }, x]';
  const rows = [{
    bindings: { x: 'outer' },
    expressions: [
      { text: 'x := "outer"', value: true },
      { text: expr, value: [[false, 'outer'], 'outer'] },
    ],
  }];
  assert.equal(rego({ query: `x := "outer"; ${expr}` }), resultSetText(rows));
});

test('a name bound in the head can be declared outside the comprehension', () => {
  const rows = [{
    bindings: { i: 99, s: [1, 3] },
    expressions: [
      { text: 's := {input[i] | true}', value: true },
      { text: 'i := 99', value: true },
      { text: '[s,i]', value: [[1, 3], 99] },
    ],
  }];
  const spec = { query: 's := {input[i] | true}; i := 99; [s,i]', input: '[3,1]' };
  assert.equal(rego(spec), resultSetText(parseExact(JSON.stringify(rows))));
});

test('propagates a complete rule conflict after collecting an earlier element', () => {
  const query = '{data.p[k] | k := input[_]}';
  const modules = ['package p\nok := 0\nbad := 1\nbad := 2'];
  assert.equal(rego({ query, modules, input: '["ok"]' }), resultSetText([
    { expressions: [{ text: query, value: parseExact('[0]') }] },
  ]));
  assert.throws(() => rego({ query, modules, input: '["ok","bad"]' }), {
    name: 'RegoError',
    code: 'eval_conflict_error',
    message: 'rule data.p.bad produced conflicting values:\n  1 at module-0.rego:3\n  2 at module-0.rego:4',
  });
});

test('rejects empty and comment-only bodies', () => {
  for (const query of ['{1 | }', '{1 | # comment\n}']) {
    assert.throws(() => rego({ query }), {
      name: 'RegoError',
      code: 'rego_parse_error',
      message: 'found empty body',
    });
  }
});

for (const query of ['{1 | true;}', '{1 | true false}']) {
  test(query, () => {
    assert.throws(() => rego({ query }), { name: 'RegoError', code: 'rego_parse_error' });
  });
}
