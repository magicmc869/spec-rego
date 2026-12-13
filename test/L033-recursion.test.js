import assert from 'node:assert/strict';
import test from 'node:test';
import { compileProgram } from '../src/core/compile.js';
import { rego } from '../src/index.js';
import { parseModule, parseQuery } from '../src/parser/parser.js';

const limit = { code: 'rego_compile_error', message: 'error limit reached' };

// Error lists verified against three OPA v1.23.0 runs per case.
const cases = [
  ['reports the cycle from each definition in source order', [
    'package p\nz := y\ny := z\nb := z',
  ], [
    'rule data.p.z is recursive: data.p.z -> data.p.y -> data.p.z',
    'rule data.p.y is recursive: data.p.y -> data.p.z -> data.p.y',
  ]],
  ['separates a recursive definition from an acyclic definition of the same document', [
    'package p\nb := a\na := 1\na := b',
  ], [
    'rule data.p.b is recursive: data.p.b -> data.p.a -> data.p.b',
    'rule data.p.a is recursive: data.p.a -> data.p.b -> data.p.a',
  ]],
  ['walks a four-rule cycle before checking argument types', [
    'package p\na := b\nb := c\nc := d\nd := a',
  ], [
    'rule data.p.a is recursive: data.p.a -> data.p.b -> data.p.c -> data.p.d -> data.p.a',
    'rule data.p.b is recursive: data.p.b -> data.p.c -> data.p.d -> data.p.a -> data.p.b',
    'rule data.p.c is recursive: data.p.c -> data.p.d -> data.p.a -> data.p.b -> data.p.c',
    'rule data.p.d is recursive: data.p.d -> data.p.a -> data.p.b -> data.p.c -> data.p.d',
  ], 'count(1)'],
  ['follows a dependency through an imported call', [
    'package alpha\nimport data.beta.f as foreign\ng(x) := foreign(x)',
    'package beta\nf(x) := data.alpha.g(x)',
  ], [
    'rule data.alpha.g is recursive: data.alpha.g -> data.beta.f -> data.alpha.g',
    'rule data.beta.f is recursive: data.beta.f -> data.alpha.g -> data.beta.f',
  ]],
  ['checks recursion in a function else branch', [
    'package p\nf(x) if { false } else := f(x)',
  ], [
    'rule data.p.f is recursive: data.p.f -> data.p.f',
  ]],
  ['checks recursion across a function and a document', [
    'package p\na := f(1)\nf(x) := [a, x]',
  ], [
    'rule data.p.a is recursive: data.p.a -> data.p.f -> data.p.a',
    'rule data.p.f is recursive: data.p.f -> data.p.a -> data.p.f',
  ]],
  ['searches dependencies under negation', [
    'package p\na if { not a }',
  ], [
    'rule data.p.a is recursive: data.p.a -> data.p.a',
  ]],
  ['searches both operands of with', [
    'package p\na if { true with data.p.a as false }',
  ], [
    'rule data.p.a is recursive: data.p.a -> data.p.a',
  ]],
  ['searches the replacement under with', [
    'package p\na if { true with input as data.p.a }',
  ], [
    'rule data.p.a is recursive: data.p.a -> data.p.a',
  ]],
  ['includes a rule reached through a package extent', [
    'package p\na := data.p',
  ], [
    'rule data.p.a is recursive: data.p.a -> data.p.a',
  ]],
  ['includes a rule reached through the root extent', [
    'package p\na := data',
  ], [
    'rule data.p.a is recursive: data.p.a -> data.p.a',
  ]],
  ['does not include rules from sibling packages with a fixed key', [
    'package one\na := data.two[input.key].x',
    'package two.a\nx := 7',
  ], null],
  ['does not include a mismatched literal after a dynamic rule-head segment', [
    'package p\na[k].leaf := data.p.a.x.other if { k := "x" }',
  ], null],
  ['includes a matching literal after a dynamic rule-head segment', [
    'package p\na[k].leaf := data.p.a.x.leaf if { k := "x" }',
  ], [
    'rule data.p.a[k].leaf is recursive: data.p.a[k].leaf -> data.p.a[k].leaf',
  ]],
  ['checks references in rule head keys', [
    'package p\na[k] := 3 if { k := a }',
  ], [
    'rule data.p.a[k] is recursive: data.p.a[k] -> data.p.a[k]',
  ]],
  ['shows the full object rule head', [
    'package p\na[k] := data.p.a[k] if { k := "x" }',
  ], [
    'rule data.p.a[k] is recursive: data.p.a[k] -> data.p.a[k]',
  ]],
  ['retains different spellings of numeric rule-tree keys', [
    'package p\na[1.0] := data.p.a[1]',
  ], null],
  ['finds a numeric rule head with the same spelling', [
    'package p\na[1.0] := data.p.a[1.0]',
  ], [
    'rule data.p.a[1.0] is recursive: data.p.a[1.0] -> data.p.a[1.0]',
  ]],
  ['formats punctuation and keywords in rule names', [
    'package p["with"]["strange-key"]\na["if"] := data.p["with"]["strange-key"].a.if',
  ], [
    'rule data.p["with"]["strange-key"].a["if"] is recursive: data.p["with"]["strange-key"].a["if"] -> data.p["with"]["strange-key"].a["if"]',
  ]],
  ['treats a free index as enumeration', [
    'package p\na := y if { y := data.p[_] }',
  ], [
    'rule data.p.a is recursive: data.p.a -> data.p.a',
  ]],
  ['does not use a later binding to narrow an earlier reference', [
    'package p\na if { data.p[x]; x = "other" }',
  ], [
    'rule data.p.a is recursive: data.p.a -> data.p.a',
  ]],
  ['uses one known index to prove recursion', [
    'package p\na := data.p[x] if { x := "a" }',
  ], [
    'rule data.p.a is recursive: data.p.a -> data.p.a',
  ]],
  ['rules out recursion with a known index', [
    'package p\na := data.p[x] if { x := "other" }',
  ], null],
  ['propagates finite collection bindings', [
    'package p\na if { xs := ["b", "c"]; x := xs[_]; y := x; data.p[y] }',
  ], null],
  ['reports the choices for an enumerated index', [
    'package p\na if { x := ["a", "b"][_]; data.p[x] }',
  ], [
    'rule data.p.a may be recursive: data.p.a -> data.p.a (data.p[x] refers to data.p.a if x is "a" (x is one of ["a", "b"]))',
  ]],
  ['reports a function argument as the source of a dynamic index', [
    'package p\nf(x) := data.p[x]',
  ], [
    'rule data.p.f may be recursive: data.p.f -> data.p.f (data.p[x] refers to data.p.f if x is "f" (x is an argument of data.p.f))',
  ]],
  ['trims ref suffixes and describes input origins', [
    'package p\na if { x := input.keys[_]; y := x; data.p[y][input.y] }',
  ], [
    'rule data.p.a may be recursive: data.p.a -> data.p.a (data.p[y] refers to data.p.a if y is "a" (y comes from input.keys))',
  ]],
  ['describes a dynamic edge later in the cycle', [
    'package p\na := data.q.b',
    'package q\nb := data.p[input.key]',
  ], [
    'rule data.p.a may be recursive: data.p.a -> data.q.b -> data.p.a (data.p[input.key] in data.q.b refers to data.p.a if input.key is "a")',
    'rule data.q.b may be recursive: data.q.b -> data.p.a -> data.q.b (data.p[input.key] refers to data.p.a if input.key is "a")',
  ]],
  ['describes a direct dynamic subscript', [
    'package p\na := data.p[input.x]',
  ], [
    'rule data.p.a may be recursive: data.p.a -> data.p.a (data.p[input.x] refers to data.p.a if input.x is "a")',
  ]],
  ['describes where a dynamic rule value comes from', [
    'package p\na if { x := data.p.key; data.p[x] }\nkey := "other"',
  ], [
    `rule data.p.a may be recursive: data.p.a -> data.p.a (data.p[x] refers to data.p.a if x is "a" (x comes from rule data.p.key, whose value isn't known at compile time))`,
  ]],
  ['describes a builtin output as the source of the index', [
    'package p\na if { x := lower(input.x); data.p[x] }',
  ], [
    'rule data.p.a may be recursive: data.p.a -> data.p.a (data.p[x] refers to data.p.a if x is "a" (x is computed by lower))',
  ]],
  ['gives a general message for a condition the builtin type rules out', [
    'package p\na if { x := 1 + input.x; data.p[x] }',
  ], [
    'rule data.p.a may be recursive: data.p.a -> data.p.a (data.p[x] could refer to data.p.a)',
  ]],
  ['gives a general message for a repeated index that would need two values', [
    'package p\na if { data[x][x] }',
  ], [
    'rule data.p.a may be recursive: data.p.a -> data.p.a (data[x][x] could refer to data.p.a)',
  ]],
  ['prefers a static cycle over a possible cycle', [
    'package p\na if { x := input.key; data.p[x]; a }',
  ], [
    'rule data.p.a is recursive: data.p.a -> data.p.a',
  ]],
  ['ignores local variables that shadow rule names', [
    'package p\na := x if { a := 1; x := a }',
  ], null],
  ['lifts a reference in the rule head to a local for the diagnostic', [
    'package p\na[input.key] := data.p.a',
  ], [
    'rule data.p.a[__local0__] is recursive: data.p.a[__local0__] -> data.p.a[__local0__]',
  ]],
  ['lifts a composite rule-head key to a local for the diagnostic', [
    'package p\na[["x"]] := data.p.a[["x"]]',
  ], [
    'rule data.p.a[__local0__] is recursive: data.p.a[__local0__] -> data.p.a[__local0__]',
  ]],
  ['narrows a reference through a constant inline collection', [
    'package p\na := data.p[["other"][0]]',
  ], null],
  ['reports a hoisted collection used by a dynamic subscript', [
    'package p\na := data.p[["a", "b"][_]]',
  ], [
    'rule data.p.a may be recursive: data.p.a -> data.p.a (data.p[__local0__[_]] refers to data.p.a if __local0__[_] is "a")',
  ]],
  ['reports a hoisted builtin in a dynamic subscript', [
    'package p\na if { k := input.x; data.p[lower(k)] }',
  ], [
    'rule data.p.a may be recursive: data.p.a -> data.p.a (data.p[__local1__] refers to data.p.a if __local1__ is "a" (__local1__ is computed by lower))',
  ]],
  ['reports up to ten recursion errors before the compiler limit', [
    'package p\nx11 := x11\nx10 := x10\nx9 := x9\nx8 := x8\nx7 := x7\nx6 := x6\nx5 := x5\nx4 := x4\nx3 := x3\nx2 := x2\nx1 := x1\nx0 := x0',
  ], [
    'rule data.p.x11 is recursive: data.p.x11 -> data.p.x11',
    'rule data.p.x10 is recursive: data.p.x10 -> data.p.x10',
    'rule data.p.x7 is recursive: data.p.x7 -> data.p.x7',
    'rule data.p.x6 is recursive: data.p.x6 -> data.p.x6',
    'rule data.p.x5 is recursive: data.p.x5 -> data.p.x5',
    'rule data.p.x4 is recursive: data.p.x4 -> data.p.x4',
    'rule data.p.x3 is recursive: data.p.x3 -> data.p.x3',
    'rule data.p.x2 is recursive: data.p.x2 -> data.p.x2',
    'rule data.p.x1 is recursive: data.p.x1 -> data.p.x1',
    'rule data.p.x0 is recursive: data.p.x0 -> data.p.x0',
    limit,
  ]],
];

for (const [name, modules, messages, query = 'true'] of cases) {
  test(name, () => {
    const run = () => rego({ modules, query });
    if (messages === null) {
      assert.equal(run(), '[{"expressions":[{"text":"true","value":true}]}]');
      return;
    }
    const expected = messages.map((message) =>
      message === limit ? limit : { code: 'rego_recursion_error', message });
    assert.throws(run, (error) => {
      assert.equal(error.name, 'RegoError');
      assert.equal(error.code, expected[0].code);
      assert.equal(error.message, expected[0].message);
      assert.deepEqual(error.errors, expected);
      return true;
    });
  });
}

test('reports a conflict before checking recursion', () => {
  const modules = ['package p\na := a\na contains 1'];
  assert.throws(() => rego({ modules, query: 'true' }), {
    code: 'rego_type_error',
    message: 'conflicting rules data.p.a found',
  });
});

test('reports a reference error after ruling out recursion', () => {
  const modules = ['package p\na := data.p[x] if { x := "other" }\nconstant := 1'];
  assert.throws(() => rego({ modules, query: 'data.p.constant.x' }), {
    code: 'rego_type_error',
    message: 'undefined ref: data.p.constant.x',
  });
});

// Compile comprehension ASTs directly so these checks can run before the
// comprehension parser leaves are installed.
function term(source) {
  return parseQuery(source)[0].term;
}

function compileRuleValue(value) {
  const module = parseModule('package p\na := true');
  module.rules[0].value = value;
  return compileProgram([module], parseQuery('true'));
}

test('searches dependencies inside a nested comprehension', () => {
  const value = {
    kind: 'ObjectCompr',
    key: term('k'),
    value: { kind: 'ArrayCompr', term: term('a'), body: parseQuery('true') },
    body: parseQuery('k := "key"'),
  };
  assert.throws(() => compileRuleValue(value), {
    code: 'rego_recursion_error',
    message: 'rule data.p.a is recursive: data.p.a -> data.p.a',
  });
});

test('treats comprehension bindings as local to that body', () => {
  const value = { kind: 'ArrayCompr', term: term('x'), body: parseQuery('x := input.x; data.p[x]') };
  assert.throws(() => compileRuleValue(value), {
    code: 'rego_recursion_error',
    message: 'rule data.p.a may be recursive: data.p.a -> data.p.a (data.p[x] refers to data.p.a if x is "a")',
  });
});
