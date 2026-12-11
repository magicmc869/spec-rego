import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

// Expected results checked with the OPA v1.23.0 CLI.
test('query declarations expose their bindings and leave expression results in source order', () => {
  const query = 'some i; first := input[i]; some j; input[j]';
  assert.deepEqual(JSON.parse(rego({ query, input: '[7,false]' })), [7, false].map((first, i) => ({
    bindings: { first, i, j: 0 },
    expressions: [{ text: 'first := input[i]', value: true }, { text: 'input[j]', value: 7 }],
  })));
});

test('query declarations can shadow root documents while still binding reference keys', () => {
  const query = 'some input; out := data.rows[input]; input';
  assert.deepEqual(JSON.parse(rego({ query, input: '{}', data: '{"rows":{"key":false}}' })), [{
    bindings: { input: 'key', out: false },
    expressions: [{ text: 'out := data.rows[input]', value: true }, { text: 'input', value: 'key' }],
  }]);
});

test('referencing a root before declaring it is a compile error', () => {
  const query = 'input.key; some input; input = {"key": 1}; input.key';
  assert.throws(() => rego({ query }), {
    code: 'rego_compile_error', message: 'var input referenced above',
  });
});

test('a comparison can get a declared key from its right operand', () => {
  const query = 'some i; i < input[i]';
  assert.deepEqual(JSON.parse(rego({ query, input: '[2,1,0]' })), [{
    bindings: { i: 0 },
    expressions: [{ text: 'i < input[i]', value: true }],
  }]);
});

test('unification compares a declared key with the value it selects', () => {
  for (const expression of ['i = input[i]', 'input[i] = i']) {
    assert.deepEqual(JSON.parse(rego({ query: `some i; ${expression}`, input: '[false,1]' })), [{
      bindings: { i: 1 },
      expressions: [{ text: expression, value: true }],
    }]);
  }
});

test('query capture includes a declared key bound by a replacement', () => {
  const data = '{"rows":[false,0]}';
  const expression = 'input with input as data.rows[i]';
  assert.deepEqual(JSON.parse(rego({ query: `some i; ${expression}`, data })), [{
    bindings: { i: 1 },
    expressions: [{ text: expression, value: 0 }],
  }]);
  assert.equal(rego({ query: 'some i; false with input as data.rows[i]', data }), '[]');
});

test('declared keys enumerate in their rule and shadow a package rule', () => {
  const modules = [`package selected
key := "global"
value := [key, sub] if {
  some key, sub
  input[key][sub]
}
other := key`];
  const input = '{"chosen":[false,null]}';
  for (const [query, value] of [
    ['data.selected.value', ['chosen', 1]],
    ['data.selected.other', 'global'],
  ]) {
    assert.deepEqual(JSON.parse(rego({ modules, input, query })), [
      { expressions: [{ text: query, value }] },
    ]);
  }
  assert.equal(rego({ modules, query: 'data.selected.value', input: '{"chosen":[false,false]}' }), '[]');
});

test('unused declarations are compile errors in both queries and rules', () => {
  const cases = [
    [{ query: 'some key, ignored; input[key]', input: '{"chosen":1}' }, 'ignored'],
    [{ query: 'some _, _; input', input: 'true' }, '_'],
    [{ query: 'some x with.foo' }, 'x'],
    [{ query: 'true', modules: ['package p\nvalue := 3 if { some key; true }'] }, 'key'],
  ];
  for (const [options, name] of cases) {
    assert.throws(() => rego(options), { code: 'rego_compile_error', message: `declared var ${name} unused` });
  }
});

test('a declaration can shadow the input document inside one rule', () => {
  const modules = ['package roots\nlocal := input if { some input; input = null }\noutside := input'];
  const input = '{"external":true}';
  const query = 'data.roots.local; data.roots.outside';
  assert.deepEqual(JSON.parse(rego({ modules, input, query })), [{
    expressions: [
      { text: 'data.roots.local', value: null },
      { text: 'data.roots.outside', value: { external: true } },
    ],
  }]);
});

test('a local data reference in a rule head does not recurse into the rule tree', () => {
  const modules = ['package roots\nlocal := data.roots.local if { some data; data = {"roots":{"local":1}} }'];
  const query = 'data.roots.local';
  assert.deepEqual(JSON.parse(rego({ modules, query })), [{
    expressions: [{ text: query, value: 1 }],
  }]);
});

test('plain declarations require variables and reject with modifiers', () => {
  for (const query of ['some x,; x = 1', 'some x with input as 1', 'some 1; true']) {
    assert.throws(() => rego({ query }), { code: 'rego_parse_error' });
  }
});
