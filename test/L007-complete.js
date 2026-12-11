import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

const policy = (...rules) => ['package checks', ...rules, ''].join('\n');
const answer = 'data.checks.answer';

// Expected results and messages verified against OPA v1.23.0.
const cases = [
  {
    name: 'equal head alternatives preserve the first numeric spelling',
    modules: [policy('answer := input.values[_]')],
    input: '{"values":[1.0,1,1e0]}',
    query: 'data.checks.answer; data.checks.answer',
    result: '[{"expressions":[{"text":"data.checks.answer","value":1.0},{"text":"data.checks.answer","value":1.0}]}]',
  },
  {
    name: 'a single definition reports only its first unequal value',
    modules: [policy('answer := input.values[i] if input.enabled[i]')],
    input: '{"values":[9,1.0,1,2,3],"enabled":[false,true,true,true,true]}',
    query: answer,
    conflict: [
      'rule data.checks.answer produced conflicting values:',
      '  1.0 at module-0.rego:2',
      '  2 at module-0.rego:2',
    ].join('\n'),
  },
  {
    name: 'an undefined head permits a later false value',
    modules: [policy('answer := input.missing if input.active', 'answer := false')],
    input: '{"active":true}',
    query: answer,
    result: '[{"expressions":[{"text":"data.checks.answer","value":false}]}]',
  },
  {
    name: 'a false body skips a conflicting head dependency',
    modules: [policy('answer := broken if false', 'broken := 1', 'broken := 2')],
    query: answer,
    result: '[]',
  },
  {
    name: 'agreeing heads stop after the first successful definition',
    modules: [policy('answer if true', 'answer if broken', 'broken := 1', 'broken := 2')],
    query: answer,
    result: '[{"expressions":[{"text":"data.checks.answer","value":true}]}]',
  },
  {
    name: 'agreeing collection heads stop after the first successful definition',
    modules: [policy('answer := [1] if true', 'answer := [1] if broken', 'broken := 1', 'broken := 2')],
    query: answer,
    result: '[{"expressions":[{"text":"data.checks.answer","value":[1]}]}]',
  },
  {
    name: 'a prior dependency conflict retains its document path and locations',
    modules: [policy('answer := broken', 'broken := 3', 'broken := 4')],
    query: answer,
    conflict: [
      'rule data.checks.broken produced conflicting values:',
      '  3 at module-0.rego:3',
      '  4 at module-0.rego:4',
    ].join('\n'),
  },
  {
    name: 'a dependency failure after a conflict ends diagnostic collection',
    modules: [policy('answer := 1', 'answer := 2', 'answer := 3', 'answer := broken.missing',
      'answer := 4', 'broken := input.first', 'broken := input.second')],
    input: '{"first":{"a":1},"second":{"a":2}}',
    query: answer,
    conflict: [
      'rule data.checks.answer produced conflicting values:',
      '  1 at module-0.rego:2',
      '  2 at module-0.rego:3',
      '  3 at module-0.rego:4',
    ].join('\n'),
  },
  {
    name: 'a nested path prints keyword and punctuation keys in brackets',
    modules: [policy('# comment', 'answer["if"]["a.b"][42] := "a  b"', 'answer["if"]["a.b"][42] := null')],
    query: 'data.checks.answer["if"]["a.b"][42]',
    conflict: [
      'rule data.checks.answer["if"]["a.b"][42] produced conflicting values:',
      '  "a b" at module-0.rego:3',
      '  null at module-0.rego:4',
    ].join('\n'),
  },
  {
    name: 'a second body has its own source line',
    skip: 'The credited parser does not accept consecutive bodies on one rule head.',
    modules: [policy('answer := 1 if {', '  input.a', '} {', '  input.b', '}', 'answer := 2')],
    input: '{"a":false,"b":true}',
    query: answer,
    conflict: [
      'rule data.checks.answer produced conflicting values:',
      '  1 at module-0.rego:4',
      '  2 at module-0.rego:7',
    ].join('\n'),
  },
  {
    name: 'conflict values use Rego formatting and truncate by code point',
    modules: [policy('answer := input.long', 'answer := input.obj')],
    input: JSON.stringify({ long: '😀'.repeat(100), obj: { z: 1, a: [2, false] } }),
    query: answer,
    conflict: [
      'rule data.checks.answer produced conflicting values:',
      `  "${"😀".repeat(79)}... at module-0.rego:2`,
      '  {"a": [2, false], "z": 1} at module-0.rego:3',
    ].join('\n'),
  },
  {
    name: 'conflict diagnostics stop after ten values',
    modules: [policy(...Array.from({ length: 12 }, (_, i) => `answer := ${i}`))],
    query: answer,
    conflict: [
      'rule data.checks.answer produced conflicting values:',
      '  0 at module-0.rego:2',
      '  1 at module-0.rego:3',
      '  2 at module-0.rego:4',
      '  3 at module-0.rego:5',
      '  4 at module-0.rego:6',
      '  5 at module-0.rego:7',
      '  6 at module-0.rego:8',
      '  7 at module-0.rego:9',
      '  8 at module-0.rego:10',
      '  9 at module-0.rego:11',
      '  ...',
    ].join('\n'),
  },
  {
    name: 'the conflict lists the first unequal value from each matching definition',
    modules: [policy('answer := input.first[_]', 'answer := input.second[_]', 'answer := input.third[_]',
      'answer := input.missing')],
    input: '{"first":[1,2,3],"second":[1,4,5],"third":[6,7]}',
    query: answer,
    conflict: [
      'rule data.checks.answer produced conflicting values:',
      '  1 at module-0.rego:2',
      '  2 at module-0.rego:2',
      '  4 at module-0.rego:3',
      '  6 at module-0.rego:4',
    ].join('\n'),
  },
  {
    name: 'a cached zero value can be used through multiple heads',
    modules: [policy('answer := input.value', 'first := answer', 'second := answer')],
    input: '{"value":0}',
    query: 'data.checks.first; data.checks.second',
    result: '[{"expressions":[{"text":"data.checks.first","value":0},{"text":"data.checks.second","value":0}]}]',
  },
];

for (const { name, result, conflict, skip, ...request } of cases) {
  test(name, { skip }, () => {
    if (conflict === undefined) {
      assert.equal(rego(request), result);
    } else {
      assert.throws(() => rego(request), { code: 'eval_conflict_error', message: conflict });
    }
  });
}

test('a numeric ground head retains reference type checking', () => {
  const modules = [policy('answer[1] := 7')];
  for (const query of ['data.checks.answer[1].missing', 'data.checks.answer[1.0].missing']) {
    assert.throws(() => rego({ modules, query }), {
      code: 'rego_type_error',
      message: `undefined ref: ${query}`,
    });
  }
});
