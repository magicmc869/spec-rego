import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

const query = 'data.policy.p';
const success = JSON.stringify([{ expressions: [{ text: query, value: true }] }]);

function policy(body, options = {}) {
  const { version = 'rego.v2', input, strict, definitions = '' } = options;
  return {
    modules: [`package policy\nimport ${version}\n${definitions}p if { ${body} }\n`],
    query, input, strict,
  };
}

// Expected outcomes were verified with OPA v1.23.0.
test('short-circuits logical operands in strict mode', () => {
  const options = { strict: true };
  assert.equal(rego(policy('false and 1 / 0 > 0', options)), '[]');
  assert.equal(rego(policy('true or 1 / 0 > 0', options)), success);
  assert.throws(() => rego(policy('true and 1 / 0 > 0', options)), {
    code: 'eval_builtin_error',
    message: 'div: divide by zero',
  });
});

test('stops enumerating a logical operand after its first success', () => {
  const options = { strict: true, input: '[2,"invalid operand"]' };
  assert.equal(rego(policy('{ input[_] / 1 > 0 } and true', options)), success);
});

test('resolves grouped negation and conjoins before disjoining', () => {
  assert.equal(rego(policy('not { false; true } and true')), success);
  assert.equal(rego(policy('(not false) and true')), success);
  assert.equal(rego(policy('true and { true; false } or false')), '[]');
});

test('shares the outer scope while keeping operand declarations local', () => {
  const body = 'x := 2; { x := 1; x == 1 } and { x == 2 }; x == 2';
  assert.equal(rego(policy(body)), success);
  assert.equal(rego(policy('true and { x := 1 }')), success);
  assert.throws(() => rego(policy('true and x := 1 or true')), {
    code: 'rego_compile_error',
    message: 'cannot assign vars inside implicit and operand',
  });
  assert.throws(() => rego(policy('{ x := 1 } and { x == 1 }')), {
    code: 'rego_unsafe_var_error',
    message: 'var x is unsafe',
  });
  assert.throws(() => rego(policy('false or input.x[i]; i == 1')), {
    code: 'rego_unsafe_var_error',
    message: 'var i is unsafe',
  });
});

test('keeps logical operand bindings local inside comprehensions', () => {
  assert.throws(() => rego({
    modules: ['package policy\nimport rego.v2\np := [1 | true or { x := 1 }; x == 1]'],
    query,
  }), {
    code: 'rego_unsafe_var_error',
    message: 'var x is unsafe',
  });
});

test('gates negation bodies and logical keywords per module', () => {
  const options = { version: 'future.keywords.or' };
  assert.equal(rego(policy('not {false}', options)), '[]');
  assert.equal(rego(policy('not {false}')), success);
  assert.equal(rego(policy('not {x | x := input[_]}', { ...options, input: '[1]' })), '[]');
  assert.throws(() => rego(policy('not (false or true)', options)), { code: 'rego_parse_error' });
  assert.throws(() => rego(policy('not {false, true}')), { code: 'rego_parse_error' });
  assert.throws(() => rego(policy('or = 1')), { code: 'rego_parse_error' });
  assert.equal(rego(policy('input.or or false', { input: '{"or":true}' })), success);
});

test('distinguishes brace operands from parenthesized collection terms', () => {
  assert.throws(() => rego(policy('{1, 2} and true')), { code: 'rego_parse_error' });
  assert.throws(() => rego(policy('true or {}')), { code: 'rego_parse_error' });
  assert.equal(rego(policy('({1, 2}[1]) and true')), success);
});

test('checks variables used by implicit and explicit negation', () => {
  assert.throws(() => rego(policy('not input.x[i]')), {
    code: 'rego_unsafe_var_error',
    message: 'var i is unsafe',
  });
  assert.equal(rego(policy('not { input.x[i] }', { input: '{"x":[]}' })), success);
  assert.equal(rego(policy('not (input.a with input as {})', {
    version: 'future.keywords.not',
    input: '{"a":true}',
  })), success);
});

test('a conflict in a reached operand propagates with its source locations', () => {
  const options = { definitions: 'q := 1\nq := 2\n' };
  assert.equal(rego(policy('true or q', options)), success);
  assert.throws(() => rego(policy('false or q', options)), {
    code: 'eval_conflict_error',
    message: 'rule data.policy.q produced conflicting values:\n  1 at module-0.rego:3\n  2 at module-0.rego:4',
  });
});
