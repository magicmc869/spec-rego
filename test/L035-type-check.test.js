import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

const policy = (rules) => [`package sample\n${rules}`];

// Expected messages were checked with opa eval --format json on OPA v1.23.0.
const errors = [
  ['checks nested calls before their containing operator', 'missing(other())', 'undefined function other'],
  ['checks rules even when the query ignores them', 'true', 'undefined function missing', policy('p := missing(1)')],
  ['reports builtin arity before checking the operands', 'lt([1].foo, 2, 3, 4)', 'lt: arity mismatch'],
  ['rejects explicit outputs in nested calls', 'x := gt(1, 2, true)', 'gt: arity mismatch'],
  ['reports user function arity in a module', 'true', 'function data.sample.f has arity 1, got 0 arguments',
    policy('f(x) := 7\np if f()')],
  ['reports user function arity in a query', 'data.sample.f()', 'data.sample.f: arity mismatch', policy('f(x) := 7')],
  ['checks the output of nested calls', 'count(gt(1, 2))', 'count: invalid argument(s)'],
  ['checks explicit output types', 'count(input, "1")', 'count: invalid argument(s)'],
  ['checks known elements of a partially typed array', 'concat(",", [input, 3])', 'concat: invalid argument(s)'],
  ['checks nested collection types', 'sum({1, "x"})', 'sum: invalid argument(s)'],
  ['propagates argument types from a function body', 'data.sample.f(1)', 'data.sample.f: invalid argument(s)',
    policy('f(x) := x if { count(x, 1) }')],
  ['carries function result element types into output variables', 'data.sample.f(1, z); z[0].x',
    'undefined ref: z[0].x', policy('f(x) := [true]')],
  ['reports the full ref when a function is used as a document', 'data.sample.f.x',
    'function data.sample.f.x used as reference, not called', policy('f(x) := x')],
  ['checks a rule inferred through a forward dependency', 'true', 'undefined ref: data.sample.p.foo',
    policy('q := p.foo\np := 1')],
  ['reports the earliest invalid expression in a rule', 'true', 'count: invalid argument(s)',
    policy('p := count(true) if { sum(true) }')],
  ['binds types through a top-level equality alias', 'x = y; y = 1; x = "s"', 'match error'],
  ['checks both occurrences of a destructured variable', '[x, x] = [1, "s"]', 'match error'],
  ['rejects a different static object key during unification', '{"a": x} = {"b": y}; x = 1; y = 2', 'match error'],
  ['uses a set member’s type for a scalar lookup', 'x := {true,"x"}; count(x[true])', 'count: invalid argument(s)'],
  ['checks dictionary keys inferred in a rule', 'data.sample.p[0]', 'undefined ref: data.sample.p[0]',
    policy('p[x] := true if { x := "a" }')],
  ['carries the value type of a composite rule key to the query', 'count(data.sample.p[{"a": "b"}])',
    'count: invalid argument(s)', policy('p[{"a": "b"}] := true')],
  ['checks body expressions in a comprehension', 'x := [y | y := 1; count(y)]', 'count: invalid argument(s)'],
  ['checks references to results of comprehensions', 'x := [x | x = 1]; x[0].bad', 'undefined ref: x[0].bad'],
  ['uses brackets when a dot segment is a keyword', '[1].if', 'undefined ref: [1]["if"]'],
  ['preserves Unicode in ref keys', '[1]["\ue000"]', 'undefined ref: [1]["\ue000"]'],
  ['checks the fixed array length when an index is a constant', 'x := [1]; x[2]', 'undefined ref: x[2]'],
  ['rejects integral decimals as static array indices', 'x := [1]; x[0.0]', 'undefined ref: x[0.0]'],
];

for (const [name, query, message, modules] of errors) {
  test(name, () => assert.throws(() => rego({ query, modules }), { code: 'rego_type_error', message }));
}

// These near twins compile and have the same canonical results as opa eval.
const successes = [
  ['leaves a composite equality free to fail at evaluation', '[x, y] = [y, 1]; x = "s"', '[]'],
  ['allows a correctly typed lookup of an absent set member', '{1}[2]', '[]'],
  ['allows iteration over an empty array', 'x := []; x[i]', '[]'],
  ['leaves the input document unconstrained', 'input.foo[true]', '[]'],
  ['leaves the base document unconstrained without virtual rules', 'root := data; root[1.0]; root[1]',
    '[]', undefined, undefined, '{"1":true,"1.0":false}'],
  ['accepts either argument type of an overloaded function', 'data.sample.f("a")',
    '[{"expressions":[{"text":"data.sample.f(\\"a\\")","value":true}]}]', policy('f(1) := 7\nf("a") := true')],
  ['allows an empty array when the function expects an array of unknown length', 'data.sample.f([])',
    '[{"expressions":[{"text":"data.sample.f([])","value":0}]}]', policy('f(x) := 0 if { x = [i | i = 1; false] }')],
];

for (const [name, query, result, modules, input, data] of successes) {
  test(name, () => assert.equal(rego({ query, modules, input, data }), result));
}
