import assert from 'node:assert/strict';
import test from 'node:test';
import { compileProgram } from '../src/core/compile.js';
import { Context, Env } from '../src/core/env.js';
import { evalBody, first } from '../src/core/eval.js';
import { parseJSON } from '../src/core/json.js';
import { rego } from '../src/index.js';
import { parseModule, parseQuery } from '../src/parser/parser.js';
import { jsonOf } from '../src/result.js';

// Expected results checked with OPA v1.23.0.
function checkRows(expressions, input, bindings) {
  const actual = rego({ ...input, query: expressions.join('; ') });
  const captured = expressions.map((text) => ({ text, value: true }));
  assert.deepEqual(JSON.parse(actual), bindings.map((row) => ({ bindings: row, expressions: captured })));
}

test('document roots can initialize query locals with the same names', () => {
  const record = { a: { flag: false }, b: { flag: null } };
  const input = { record };
  checkRows(
    ['input := input', 'data := input.record', 'key := data[k]', 'flag := key.flag'],
    { input: JSON.stringify(input) },
    [
      { input, data: record, k: 'a', key: record.a, flag: false },
      { input, data: record, k: 'b', key: record.b, flag: null },
    ],
  );
  const data = '{"1":true,"1.0":false}';
  assert.equal(rego({ data, query: 'data := data; x := data[1.0]; y := data[1]' }), '[]');
});

test('wildcard iteration keeps repeated rows and named underscore variables', () => {
  checkRows(['x := input[_]', '_ := x'], { input: '[false,false]' }, [{ x: false }, { x: false }]);
  checkRows(['_visible := input.x', '_ := input.y'], { input: '{"x":-0,"y":null}' }, [{ _visible: -0 }]);
});

test('a direct assign call behaves like an assignment literal', () => {
  checkRows(['assign(x, input)', 'copy := x'], { input: 'false' }, [{ x: false, copy: false }]);
  assert.equal(rego({ query: 'out := assign(input.missing, 1)', input: '{}' }), '[]');
  assert.throws(() => rego({ query: 'out := assign(2, 1)' }), {
    code: 'eval_internal_error', message: 'unsupported built-in: assign',
  });
});

test('direct assignment declares a rule local even when the package defines its name', () => {
  const modules = ['package p\nx := false\nr := x if { assign(x, input["🦊"]) }'];
  const query = 'data.p.r';
  const input = '{"🦊":900719925474099300000000000001}';
  assert.equal(rego({ query, modules, input }),
    '[{"expressions":[{"text":"data.p.r","value":900719925474099300000000000001}]}]');
});

test('assign calls check arity and distinguish output calls from declarations', () => {
  for (const query of ['assign()', 'assign(1)', 'assign(1, 2, 3, 4)', 'value := assign(1, 2, 3)']) {
    assert.throws(() => rego({ query }), { code: 'rego_type_error', message: 'assign: arity mismatch' });
  }
  for (const strict of [false, true]) {
    assert.equal(rego({ query: 'assign(1, input.missing, out)', input: '{}', strict }), '[]');
    assert.equal(rego({ query: 'assign(1, 2, input.missing)', input: '{}', strict }), '[]');
    assert.throws(() => rego({ query: 'assign(1, 2, out)', strict }), {
      code: 'eval_internal_error', message: 'unsupported built-in: assign',
    });
  }
  assert.throws(() => rego({ query: 'assign(1, 2, 3)' }), {
    code: 'rego_type_error', message: 'assign: invalid argument(s)',
  });
});

test('assignment checks invalid targets and function shadowing at compile time', () => {
  const cases = [
    ['true; input.field := input.missing', [], 'cannot assign to ref'],
    ['true', ['package p\nrule if { data := false }'], 'variables must not shadow data (use a different variable name)'],
    ['x := 1; out := x["f"]()', [], 'called function x.f shadowed'],
  ];
  for (const [query, modules, message] of cases) {
    assert.throws(() => rego({ query, modules }), { code: 'rego_compile_error', message });
  }
  assert.throws(() => rego({ query: 'count := 1; count([])' }), {
    code: 'rego_type_error', message: 'undefined function count',
  });
});

test('assignment validation precedes type and safety checks in the credited modules stage', () => {
  for (const [query, message] of [
    ['"λ" := unknown(input)', 'cannot assign to string'],
    ['false := unbound', 'cannot assign to boolean'],
    ['unknown(input); null := input', 'cannot assign to null'],
    ['x := 1; x := 2; false := unbound', 'var x assigned above'],
    ['old := input["🦊"]; input := 1', 'var input referenced above'],
    ['data := data.box', 'var data referenced above'],
  ]) {
    assert.throws(() => rego({ query }), { code: 'rego_compile_error', message });
  }
});

test('a negated assignment is rejected by the locals stage', () => {
  assert.throws(() => rego({ query: 'not x := input' }), {
    code: 'rego_compile_error', message: 'cannot assign vars inside negated expression',
  });
  assert.throws(() => rego({ query: 'not assign(1, 2, out)' }), {
    code: 'rego_compile_error', message: 'cannot assign vars inside negated expression',
  });
});

test('a nested declaration reads the outer value until its assignment', () => {
  // The comprehension parser and evaluator belong to later leaves. Pass the
  // documented comprehension AST to the compiler and evaluate its body directly.
  const query = parseQuery('x := input; result := input; copy := x');
  query[1].term.args[1] = {
    kind: 'ArrayCompr',
    text: '[x | before := x; x := before.next]',
    term: parseQuery('x')[0].term,
    body: parseQuery('before := x; x := before.next'),
  };
  const program = compileProgram([], query);
  const env = Env.of(new Context({ program, input: parseJSON('{"next":false}') }));
  const [assignment, result, copy] = program.query;
  const [outer] = evalBody([assignment], env);
  const comprehension = result.term.args[1];
  const values = Array.from(evalBody(comprehension.body, outer), (inner) => first(comprehension.term, inner)[0]);
  assert.deepEqual(values, [false]);
  assert.equal(jsonOf(first(copy.term.args[1], outer)[0]), '{"next":false}');
});

test('a rule head sees its body local when the package also defines that name', () => {
  const mod = parseModule('package p\nx := false\nreport := x if { x := input }', 0);
  const program = compileProgram([mod], parseQuery('data.p.report'));
  const env = Env.of(new Context({ program, input: parseJSON('{"next":false}') }));
  const rule = mod.rules[1];
  const [matched] = evalBody(rule.body, env);
  assert.equal(jsonOf(first(rule.value, matched)[0]), '{"next":false}');
});

test('object assignment patterns validate values in key order', () => {
  const query = parseQuery('target := input');
  const term = (text) => parseQuery(text)[0].term;
  query[0].term.args[0] = {
    kind: 'ObjectTerm',
    text: '{"z": true, "a": 1}',
    entries: [[term('"z"'), term('true')], [term('"a"'), term('1')]],
  };
  assert.throws(() => compileProgram([], query), {
    code: 'rego_compile_error', message: 'cannot assign to number',
  });
});

test('only the last value at a repeated pattern key can declare a local', () => {
  const query = parseQuery('target := input');
  const term = (text) => parseQuery(text)[0].term;
  query[0].term.args[0] = {
    kind: 'ObjectTerm',
    text: '{"a": true, "a": x}',
    entries: [[term('"a"'), term('true')], [term('"a"'), term('x')]],
  };
  const program = compileProgram([], query);
  const { entries } = program.query[0].term.args[0];
  const [[key, value]] = entries;
  assert.equal(entries.length, 1);
  assert.equal(key.value, 'a');
  assert.equal(value.sourceName, 'x');
});
