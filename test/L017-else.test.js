import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

// These results and errors were verified with OPA v1.23.0.
const cases = [
  {
    name: 'false is a defined result and skips a later builtin error',
    rules: 'p := false if true else := 1 / input.divisor',
    input: '{"divisor":0}',
    strict: true,
    value: false
  },
  {
    name: 'a branch keeps backtracking until its head is defined',
    rules: 'p := item.value if { item := input.items[_] } else := "fallback"',
    input: '{"items":[{},{"value":null}]}',
    value: null
  },
  {
    name: 'a body binding from a failed branch stays local',
    rules: 'p := x if { x := 2; false }\nelse := x if { x := 3 }',
    value: 3
  },
  {
    name: 'the complete rule default follows all undefined branches',
    rules: 'default p := 10\np := input.value if true\nelse := input.other if true',
    value: 10
  },
  {
    name: 'a repeated function parameter is matched on each branch',
    rules: 'f([x,x]) := 10 if x > 0\nelse := x\ndefault f(x) := 99',
    query: '[data.chain.f([0,0]), data.chain.f([0,1])]',
    value: [0, 99]
  },
  {
    name: 'a function output can capture a false result from a fallback',
    rules: 'f(x) := x if x > 0 else := false',
    query: 'data.chain.f(-1, result)',
    bindings: { result: false },
    value: true
  },
  {
    name: 'a function output constraint can select a fallback',
    rules: 'f(x) := x if true else := 2',
    query: 'data.chain.f(1, 2)',
    value: true
  },
  {
    name: 'the winning branch can produce equal values on multiple paths',
    rules: 'p := "first" if false\nelse := input.items[_]',
    input: '{"items":[3,3]}',
    value: 3
  },
  {
    name: 'a single fallback branch can conflict with itself',
    rules: 'p := "first" if false\nelse := input.items[_]',
    input: '{"items":[3,4]}',
    error: {
      code: 'eval_conflict_error',
      message: 'rule data.chain.p produced conflicting values:\n  3 at module-0.rego:4\n  4 at module-0.rego:4'
    }
  },
  {
    name: 'a winning fallback conflicts with a definition in another module',
    rules: ['p := 1 if false\n# a separate location\nelse := 2', 'p := 3'],
    error: {
      code: 'eval_conflict_error',
      message: 'rule data.chain.p produced conflicting values:\n  2 at module-0.rego:5\n  3 at module-1.rego:3'
    }
  },
  {
    name: 'function conflicts list the producing branches',
    rules: 'f(x) := x if x > 0\nelse := 2\nf(x) := x if x < -10\nelse := 3',
    query: 'data.chain.f(0)',
    error: {
      code: 'eval_conflict_error',
      message: 'function data.chain.f produced conflicting values for the same inputs:\n' +
        '  2 at module-0.rego:4\n' +
        '  3 at module-0.rego:6'
    }
  },
  {
    name: 'fallback conflict locations include the module preamble',
    rules: 'p := 1 if false\nelse := 2\np := 3',
    preamble: '\n# before package\n',
    error: {
      code: 'eval_conflict_error',
      message: 'rule data.chain.p produced conflicting values:\n  2 at module-0.rego:6\n  3 at module-0.rego:7'
    }
  },
  {
    name: 'a builtin error in a failed branch is undefined in ordinary mode',
    rules: 'p := 1 / input.divisor if true else := "fallback"',
    input: '{"divisor":0}',
    value: 'fallback'
  },
  {
    name: 'a builtin error in the head preserves later body bindings',
    rules: 'p := 1 / x if { x := input.values[_] } else := 2',
    input: '{"values":[0,1]}',
    value: 1
  },
  {
    name: 'a builtin error in a body literal preserves earlier backtracking',
    rules: 'p := x if { x := input.values[_]; n := 1 / x; n > 0 } else := 2',
    input: '{"values":[0,1]}',
    value: 1
  },
  {
    name: 'identical constant collection heads can stop after the first result',
    rules: 'p := {"a":[1]} if true else := {"a":[1]}\n' +
      'p := {"a":[1]} if { n := 1 / input.divisor; n > 0 } else := {"a":[1]}',
    input: '{"divisor":0}',
    strict: true,
    value: { a: [1] }
  },
  {
    name: 'a builtin error in a failed branch is reported in strict mode',
    rules: 'p := 1 / input.divisor if true else := "fallback"',
    input: '{"divisor":0}',
    strict: true,
    error: { code: 'eval_builtin_error', message: 'div: divide by zero' }
  },
  {
    name: 'a builtin error found during conflict replay leaves the conflict intact',
    rules: 'p := 1 if true else := 2\np := 2 if true else := 3\np := 3 if { n := 1 / input.divisor; n > 0 }',
    input: '{"divisor":0}',
    strict: true,
    error: {
      code: 'eval_conflict_error',
      message: 'rule data.chain.p produced conflicting values:\n  1 at module-0.rego:3\n  2 at module-0.rego:4'
    }
  }
];

for (const { name, rules, preamble = '', query = 'data.chain.p', input, strict, value, bindings, error } of cases) {
  test(name, () => {
    const modules = [rules].flat().map((body) => `${preamble}package chain\n\n${body}`);
    const run = () => rego({ modules, query, input, strict });
    if (error !== undefined) {
      assert.throws(run, error);
      return;
    }
    const row = { expressions: [{ text: query, value }] };
    if (bindings !== undefined) row.bindings = bindings;
    assert.deepEqual(JSON.parse(run()), [row]);
  });
}
