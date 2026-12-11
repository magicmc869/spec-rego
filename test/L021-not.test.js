import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';
import { parseQuery } from '../src/parser/parser.js';

// End-to-end expectations were verified with OPA v1.23.0.
test('negation filters each outer binding and preserves the successful rows', () => {
  const expressions = ['i := input.keys[_]', 'not input.flags[i]', 'value := input.keys[i]'];
  const actual = rego({
    input: '{"keys":[0,1,2],"flags":[true,false]}',
    query: expressions.join('; '),
  });
  assert.deepEqual(JSON.parse(actual), [1, 2].map((i) => ({
    bindings: { i, value: i },
    expressions: expressions.map((text) => ({ text, value: true })),
  })));
});

test('negation keeps the full expression text across a comment and newline', () => {
  const query = 'not # operand on the next line\n  (input.disabled)';
  const actual = rego({ input: '{"disabled":false}', query });
  assert.deepEqual(JSON.parse(actual), [{ expressions: [{ text: query, value: true }] }]);
});

test('a successful output match or unification defeats negation even for false', () => {
  assert.equal(rego({ query: 'not equal(1, 2, false)' }), '[]');
  assert.equal(rego({ query: 'not false = false' }), '[]');
  const query = 'not equal(1, 2, true)';
  assert.deepEqual(JSON.parse(rego({ query })), [{ expressions: [{ text: query, value: true }] }]);
});

test('negation leaves a with modifier on the expression', () => {
  const query = 'not input.off with input as {"off": false}';
  const [literal] = parseQuery(query);
  assert.equal(literal.kind, 'Expr');
  assert.equal(literal.negated, true);
  assert.equal(literal.text, query);
  assert.equal(literal.term.text, 'input.off');
  assert.equal(literal.with[0].target.text, 'input');
  assert.equal(literal.with[0].value.text, '{"off": false}');
});

test('negation rejects keyword literals and preserves the assignment compile error', () => {
  for (const query of ['not not false', 'not some x', 'not every x in [] { true }']) {
    assert.throws(() => rego({ query }), { code: 'rego_parse_error' });
  }
  assert.throws(() => rego({ query: 'false; not x := input.value' }), {
    code: 'rego_compile_error',
    message: 'cannot assign vars inside negated expression',
  });
});

test('a rule conflict propagates out of negation', () => {
  assert.throws(() => rego({
    modules: ['package policy\n\np := 1\np := 2\n'],
    query: 'not data.policy.p',
  }), {
    code: 'eval_conflict_error',
    message: 'rule data.policy.p produced conflicting values:\n  1 at module-0.rego:3\n  2 at module-0.rego:4',
  });
});

test('undefined nested operands are evaluated before negation', () => {
  assert.equal(rego({ query: 'not equal(input.missing, 1)', input: '{}' }), '[]');
  assert.equal(rego({ query: 'not input[input.missing]', input: '{}' }), '[]');
  const query = 'not input.missing = 1';
  assert.deepEqual(JSON.parse(rego({ query, input: '{}' })), [{ expressions: [{ text: query, value: true }] }]);
});

test('negation treats a non-strict builtin error as undefined', () => {
  const query = 'not 1 / 0';
  assert.deepEqual(JSON.parse(rego({ query })), [{ expressions: [{ text: query, value: true }] }]);
  assert.equal(rego({ query: 'not (1 / 0 == 1)' }), '[]');
  assert.throws(() => rego({ query, strict: true }), {
    code: 'eval_builtin_error', message: 'div: divide by zero',
  });
});

test('a negated operand can wait for a later unification', () => {
  const texts = ['x = 2', 'true', 'not x = 1'];
  assert.deepEqual(JSON.parse(rego({ query: 'not x = 1; x = 2; true' })), [{
    bindings: { x: 2 },
    expressions: texts.map((text) => ({ text, value: true })),
  }]);
  assert.throws(() => rego({ query: 'not input[_]' }), {
    code: 'rego_unsafe_var_error', message: 'var _ is unsafe',
  });
});

test('a negated block resolves bindings in its own scope', () => {
  const module = (body) => `package policy\nimport future.keywords.not\np if { not { ${body} } }`;
  const query = 'data.policy.p';
  assert.equal(rego({ modules: [module('x == 1; x = 1')], query }), '[]');
  assert.equal(rego({ modules: [module('{false}')], query }), '[]');
  assert.throws(() => rego({ modules: [module('x')], query }), {
    code: 'rego_unsafe_var_error', message: 'var x is unsafe',
  });
});

test('a grouped disjunction skips the right branch when the left holds', () => {
  const modules = [
    'package policy\nimport future.keywords\np if { not (true or conflict) }\nconflict := 1\nconflict := 2',
  ];
  assert.equal(rego({ modules, query: 'data.policy.p' }), '[]');
  assert.throws(() => rego({ query: 'not (not true)' }), { code: 'rego_parse_error' });
});
