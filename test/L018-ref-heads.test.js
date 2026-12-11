import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

// These records were captured with OPA v1.23.0 and canonicalized with tools/canon.mjs.
const conflict = { name: 'RegoError', code: 'eval_conflict_error', message: 'object keys must be unique' };
const branches = [
  'p[k].a := input.x[k]',
  'p[k].a := input.y[k]',
  'p[k].b := 3 if input.x[k]',
].join('\n');
const request = '{"x":{"a":1},"y":{"a":2},"choose":"b","pkg":"probe"}';
const matrix = 'p[k][a][b] := input.x[k][a][b]\np[k][a][b] := input.y[k][a][b]';
const cells = '{"x":{"a":{"k":{"k":3,"j":4}}},"y":{"a":{"k":{"j":5}}}}';

function evaluate(rules, input, query) {
  const modules = [rules].flat().map((body) => `package probe\n${body}\n`);
  return rego({ modules, input, query });
}

function expression(text, value) {
  return `{"text":${JSON.stringify(text)},"value":${value}}`;
}

const cases = [
  ['an array key can use the variable bound by the rule value',
    'p[[k,k]].r := input[k]', '[0,1]', 'data.probe.p', '{"[0,0]":{"r":0},"[1,1]":{"r":1}}'],
  ['an object key can use the variable bound by the rule value',
    'p[{"key":k}].r := input[k]', '[0,1]', 'data.probe.p', '{"{\\"key\\":0}":{"r":0},"{\\"key\\":1}":{"r":1}}'],
  ['set keys compare by value on lookup',
    'p[{k}].r := input[k]', '[0,1]', 'data.probe.p[{1}].r', '1'],
  ['a ref inside an array key can bind another component',
    'p[[k,input[k]]].r := k', '[0,1]', 'data.probe.p', '{"[0,0]":{"r":0},"[1,1]":{"r":1}}'],
  ['a computed suffix restricts evaluation to the requested rule head',
    branches, request, 'data.probe.p.a[input.choose]', '3'],
  ['a computed package selector still scopes the rule head',
    branches, request, 'data[input.pkg].p.a.b', '3'],
  ['ground descendants follow the dynamic rules at the enclosing prefix',
    'p.a := {"r":1}\np[k].r := 1 if input[k]', '{"a":true,"b":true}', 'data.probe.p', '{"a":{"r":1},"b":{"r":1}}'],
  ['empty descendant rules contribute no entry to the partial document',
    'p[k].r := input[k]\np.a.s contains 0 if false', '{}', 'data.probe.p', '{}'],
  ['modules can contribute different fields to a null key',
    ['p[input.k].r := input.v', 'p[input.k].s := input.v'], '{"k":null,"v":false}',
    'data.probe.p', '{"null":{"r":false,"s":false}}'],
  ['object rules and longer dynamic heads can share a prefix across modules',
    ['p[k] := input.y[k]', 'p[k].r := input.x[k]'], '{"x":{"a":1},"y":{"b":2}}',
    'data.probe.p', '{"a":{"r":1},"b":2}'],
  ['a set member lookup can exclude a conflicting set contribution',
    'p[k].r contains input[k]\np.a.r := {2}', '{"a":1}', 'data.probe.p.a.r[2]', '2'],
];

for (const [name, rules, input, query, value] of cases) {
  test(name, () => assert.equal(evaluate(rules, input, query), `[{"expressions":[${expression(query, value)}]}]`));
}

test('a repeated query selector excludes off-diagonal conflicts after a ground key', () => {
  const query = 'data.probe.p.a[i][i]';
  const expected = `[{"bindings":{"i":"k"},"expressions":[${expression(query, '3')}]}]`;
  assert.equal(evaluate(matrix, cells, query), expected);
  assert.throws(() => evaluate(matrix, cells, 'data.probe.p[i][i][i]'), conflict);
});

test('a cached enclosing object supplies the numeric spelling for a later lookup', () => {
  const texts = ['data.probe.p[1.0].r', 'data.probe.p[1]', 'data.probe.p[1].r'];
  const expressions = ['1.0', '{"r":1}', '1'].map((value, i) => expression(texts[i], value));
  const result = evaluate('p[k].r := k if input[k]', '[true,true]', texts.join('; '));
  assert.equal(result, `[{"expressions":[${expressions.join(',')}]}]`);
});

test('a narrow lookup does not hide a conflict in its enclosing branch', () => {
  assert.throws(() => evaluate(branches, request, 'data.probe.p.a.b; data.probe.p.a'), conflict);
});

test('dotted keyword heads coexist with ordinary negation', () => {
  const rules = [
    'ready := true',
    'in.results := 1',
    'not.results := 1',
    'some.results := 1',
    'every.results := 1',
    'allowed if {',
    '  in.results == 1',
    '  not.results == 1',
    '  some.results == 1',
    '  every.results == 1',
    '  not input.denied',
    '}',
  ].join('\n');
  const query = 'data.probe.allowed';
  assert.equal(evaluate(rules, '{}', query), `[{"expressions":[${expression(query, 'true')}]}]`);
  assert.equal(evaluate(rules, '{"denied":true}', query), '[]');
});
