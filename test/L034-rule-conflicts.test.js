import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

const policy = (...lines) => ['package sample', ...lines].join('\n');

// Expected outcomes verified against OPA v1.23.0.
export const cases = [
  {
    name: 'default locations follow module filename order',
    modules: [
      policy('default p := 0'),
      ...Array.from({ length: 9 }, (_, index) => policy(index === 1 ? 'default p := 2' : '')),
      policy('', 'default p := 10'),
    ],
    messages: ['multiple default rules data.sample.p found at module-0.rego:2, module-10.rego:3, module-2.rego:2'],
  },
  {
    name: 'identical defaults retain their source lines',
    modules: ['# header\n\n' + policy('# default p := 7', '', 'default p := 7', 'default p := 7')],
    messages: ['multiple default rules data.sample.p found at module-0.rego:6, module-0.rego:7'],
  },
  {
    name: 'disjoint dynamic heads can define different kinds',
    modules: [policy('p[x].left := 1 if x := input.x', 'p[y].right contains 1 if y := input.y')],
  },
  {
    name: 'partial object and dynamic reference heads can share a prefix',
    modules: [policy('p.x[y] := 1 if y := input.y', 'p.x[z].suffix := 2 if z := input.z')],
  },
  {
    name: 'a reference in the rule value can bind a head selector',
    modules: [policy('p[k] := input[k]')],
  },
  {
    name: 'rule value binding preserves an unrelated unsafe variable error',
    modules: [policy('p[k] := input[k]', 'q := x')],
    code: 'rego_unsafe_var_error',
    messages: ['var x is unsafe'],
  },
  {
    name: 'declaration errors precede conflicts',
    modules: [policy('p := 1', 'p contains 1', 'q := 1 if { x := 1; x := 2 }')],
    code: 'rego_compile_error',
    messages: ['var x assigned above'],
  },
  {
    name: 'arity conflicts precede undefined functions',
    modules: [policy('f(x) := x', 'f(x,y) := x+y', 'q := nonexistent(1)')],
    messages: ['conflicting rules data.sample.f found'],
  },
  {
    name: 'dynamic heads with the same ground suffix overlap',
    modules: [policy('p[x].left := 1 if x := input.x', 'p[y].left contains 1 if y := input.y')],
    messages: ['conflicting rules data.sample.p[y].left found'],
  },
  {
    name: 'set and object-of-sets rules cannot share a prefix',
    modules: [policy('p contains 1', 'p[x] contains 2 if x := input.x')],
    messages: ['conflicting rules data.sample.p[x] found'],
  },
  {
    name: 'a function cannot be nested under a dynamic rule',
    modules: [policy('p[x] := true if x := input.x', 'p.object := 1', 'p.f(x) := x')],
    messages: ['rule data.sample.p[x] conflicts with:\n  rule data.sample.p.f at module-0.rego:4'],
  },
  {
    name: 'descendants are sorted and covered refs are omitted',
    modules: [policy('p := 1', 'p.x[50] := 2', 'p.x[2] := 3', 'p.y.deep := 4', 'p.y := 5')],
    messages: [
      ['rule data.sample.p conflicts with:', '  rule data.sample.p.x[2] at module-0.rego:4',
        '  rule data.sample.p.x[50] at module-0.rego:3', '  rule data.sample.p.y at module-0.rego:6'].join('\n'),
      'rule data.sample.p.y conflicts with:\n  rule data.sample.p.y.deep at module-0.rego:5',
    ],
  },
  {
    name: 'rules under another module package are descendant conflicts',
    modules: [policy('p := 1'), 'package sample.p.q\nr := 2'],
    messages: ['rule data.sample.p conflicts with:\n  rule data.sample.p.q.r at module-1.rego:2'],
  },
  {
    name: 'an enclosing package supplies the first definition of a shared ref',
    modules: [policy('p := 1'), 'package sample.p.q\nr := 1', 'package sample.p\nq.r := 1'],
    messages: [
      'package sample.p conflicts with rule p defined at module-0.rego:2',
      'rule data.sample.p conflicts with:\n  rule data.sample.p.q.r at module-2.rego:2',
    ],
  },
  {
    name: 'an empty deeper package can coexist with a ground rule',
    modules: [policy('p := 1'), 'package sample.p.q'],
  },
  {
    name: 'a package at the identical path conflicts even when empty',
    modules: [policy('p["if"] := 1'), 'package sample.p["if"]'],
    messages: ['package sample.p["if"] conflicts with rule p["if"] defined at module-0.rego:2'],
  },
  {
    name: 'a package conflict sorts before the descendant conflict',
    modules: [policy('p := 1'), 'package sample.p\nq := 1'],
    messages: [
      'package sample.p conflicts with rule p defined at module-0.rego:2',
      'rule data.sample.p conflicts with:\n  rule data.sample.p.q at module-1.rego:2',
    ],
  },
  {
    name: 'non-scalar head selectors receive generated variables',
    modules: [policy('p := 1', 'p[input.x][[1]] := 2', 'other if __local0__ := 1')],
    messages: ['conflicting rules data.sample.p[__local1__][__local2__] found'],
  },
  {
    name: 'locally declared selectors retain distinct source locations',
    modules: [policy('p := 1', 'p.a[k] := 2 if k := input.x', 'p.a[k] := 3 if k := input.y')],
    messages: [
      'rule data.sample.p conflicts with:\n  rule data.sample.p.a[k] at module-0.rego:3\n  rule data.sample.p.a[k] at module-0.rego:4',
    ],
  },
  {
    name: 'hoisted selectors sort before later local declarations',
    modules: [policy('p := 1', 'p.a[k] := 2 if k := input.x', 'p.a[input.y] := 3')],
    messages: [
      'rule data.sample.p conflicts with:\n  rule data.sample.p.a[__local0__] at module-0.rego:4\n' +
        '  rule data.sample.p.a[k] at module-0.rego:3',
    ],
  },
  {
    name: 'wildcard selectors render as underscores',
    modules: [policy('p := 1', 'p[_] := 2')],
    messages: ['conflicting rules data.sample.p[_] found'],
  },
  {
    name: 'separate errors follow source order on the same line',
    modules: [policy('z := 0 z contains 1 a := 0 a contains 1')],
    messages: ['conflicting rules data.sample.z found', 'conflicting rules data.sample.a found'],
  },
  {
    name: 'different numeric spellings have separate rule-tree paths',
    modules: [policy('p[1] := 2', 'p[1.0] contains 3')],
  },
  {
    name: 'duplicate complete assignments conflict only at evaluation',
    modules: [policy('p := 1', 'p := 2')],
    query: 'data.sample.p',
    code: 'eval_conflict_error',
    messages: ['rule data.sample.p produced conflicting values:\n  1 at module-0.rego:2\n  2 at module-0.rego:3'],
  },
];

for (const { name, modules, query = 'true', code = 'rego_type_error', messages } of cases) {
  test(name, () => {
    if (messages === undefined) {
      assert.equal(rego({ modules, query }), '[{"expressions":[{"text":"true","value":true}]}]');
      return;
    }
    assert.throws(() => rego({ modules, query }), (error) => {
      assert.deepEqual(error.errors, messages.map((message) => ({ code, message })));
      return true;
    });
  });
}
