import assert from 'node:assert/strict';
import test from 'node:test';
import { checkDeclarations } from '../src/compiler/declarations.js';
import { rego } from '../src/index.js';
import { parseModule, parseQuery } from '../src/parser/parser.js';

// These inputs and expected answers were checked with OPA v1.23.0.
test('declaration errors identify the first occurrence in the scope', () => {
  const cases = [
    ['1 = 1; eq := 1', 'var eq referenced above'],
    ['input.child; input := {"child": 1}', 'var input referenced above'],
    ['x := 1 with input as x', 'var x referenced above'],
    ['some x; [x] := [1]', 'var x declared above'],
    ['some x, x, y; y := 2', 'var x declared above'],
    ['{"z": x, "a": x} := {"z": 1, "a": 2}', 'var x assigned above'],
    ['input[x]; assign(x, 1)', 'var x referenced above'],
    ['not x; x := 1', 'var x referenced above'],
  ];
  for (const [query, message] of cases) {
    assert.throws(() => rego({ query }), { code: 'rego_compile_error', message });
  }
});

test('assignments report all errors in OPA order', () => {
  const cases = [
    ['x := 1; y := 2; [x, y] := [1, 2]', ['var x assigned above', 'var y assigned above']],
    ['x := 1; y := 2; {"z": x, "a": y} := input', ['var y assigned above', 'var x assigned above']],
    ['x; x := 1; not y := 1; 1 := 2', [
      'var x referenced above', 'cannot assign vars inside negated expression', 'cannot assign to number',
    ]],
  ];
  for (const [query, messages] of cases) {
    assert.throws(() => rego({ query }), {
      errors: messages.map((message) => ({ code: 'rego_compile_error', message })),
    });
  }
  const query = '{"a": x, "a": y} := {"a": 1}; x := 2';
  assert.doesNotThrow(() => checkDeclarations({ modules: [], query: parseQuery(query) }));
});

test('rule declarations check arguments and else branches', () => {
  const cases = [
    ['f([x]) := x if { some x; x = 1 }', 'arg x redeclared'],
    ['f(x) := y if { y := x } else := x if { x := 1 }', 'arg x redeclared'],
  ];
  for (const [rule, message] of cases) {
    const modules = [`package p\n${rule}`];
    assert.throws(() => rego({ modules, query: 'true' }), { code: 'rego_compile_error', message });
  }
});

test('rule bodies report their errors before checking the query', () => {
  const modules = ['package p\nvalue := x if { some y, y }'];
  assert.throws(() => rego({ modules, query: 'x := x' }), {
    code: 'rego_compile_error', message: 'var y declared above',
  });
});

test('a logical operand can reference a name before the enclosing body declares it', () => {
  const query = [
    { kind: 'And', left: parseQuery('true'), right: parseQuery('x'), negated: false, with: [] },
    ...parseQuery('x := 1'),
  ];
  assert.throws(() => checkDeclarations({ modules: [], query }), {
    code: 'rego_compile_error', message: 'var x referenced above',
  });
});

function comprehension(name, body) {
  return { kind: 'ArrayCompr', term: parseQuery(name)[0].term, body: parseQuery(body) };
}

test('comprehensions check their own scopes in rule heads and initializers', () => {
  const mod = parseModule('package p\nvalue := 0 if { x := 7 }');
  mod.rules[0].value = comprehension('x', 'x; x := 1');
  assert.throws(() => checkDeclarations({ modules: [mod], query: [] }), {
    code: 'rego_compile_error', message: 'var x referenced above',
  });

  const query = parseQuery('x; x := 0');
  query[1].term.args[1] = comprehension('y', 'y; y := 2');
  assert.throws(() => checkDeclarations({ modules: [], query }), {
    errors: ['y', 'x'].map((name) => ({ code: 'rego_compile_error', message: `var ${name} referenced above` })),
  });
});

test('query and module declaration errors use the OPA error limit', () => {
  const body = Array.from({ length: 11 }, (_, i) => `x${i} := 0; x${i} := 1`);
  const expected = body.slice(0, 10).map((_, i) => ({
    code: 'rego_compile_error', message: `var x${i} assigned above`,
  }));
  const limit = { code: 'rego_compile_error', message: 'error limit reached' };
  const modules = [`package p\np if { ${body.slice(0, 10).join('; ')} }`];
  assert.throws(() => rego({ query: body.slice(0, 10).join('; ') }), { errors: expected });
  assert.throws(() => rego({ query: body.join('; ') }), { errors: [...expected, limit] });
  assert.throws(() => rego({ modules, query: 'true' }), { errors: [...expected, limit] });
});

test('outer bindings and bare documents can initialize new locals', () => {
  for (const body of ['x := x', 'x; some x; x = 2']) {
    const query = parseQuery('x := 1; out := 0');
    query[1].term.args[1] = comprehension('x', body);
    assert.doesNotThrow(() => checkDeclarations({ modules: [], query }));
  }
  const query = parseQuery('input := input');
  assert.doesNotThrow(() => checkDeclarations({ modules: [], query }));
  const [row] = JSON.parse(rego({ query: '[_, _] := [1, 2]' }));
  assert.equal(row.bindings, undefined);
});
