import assert from 'node:assert/strict';
import test from 'node:test';
import { unmarshal } from '../src/builtins/json-unmarshal.js';
import { rego } from '../src/index.js';

function isValid(text) {
  const result = rego({ input: JSON.stringify(text), query: 'ok = json.is_valid(input)', strict: true });
  return JSON.parse(result)[0].bindings.ok;
}

test('json.unmarshal checks only the next token after the first value', () => {
  assert.equal(unmarshal('json.unmarshal', '"first" null trailing text'), 'first');
  assert.equal(isValid('"first" null trailing text'), false);
  for (const [suffix, message] of [
    ['false', "error: invalid character '%!s(bool=false)' after top-level value"],
    ['[', "error: invalid character '[' after top-level value"],
    ['"foo"', "error: invalid character 'foo' after top-level value"],
    ['1e', 'unexpected EOF'],
  ]) {
    assert.throws(() => unmarshal('other.decoder', '1 ' + suffix), {
      code: 'eval_builtin_error',
      message: 'other.decoder: ' + message,
    });
  }
});

test('json.unmarshal reports malformed escapes with Go quoting', () => {
  for (const [text, escape] of [
    ['"\\u12x"', '`\\u12x"`'],
    ['"\\u00 0"', String.raw`"\\u00 0"`],
    ['"\\😀"', String.raw`"\\\xf0"`],
  ]) {
    assert.throws(() => unmarshal('json.unmarshal', text), {
      code: 'eval_builtin_error',
      message: 'json.unmarshal: invalid escape sequence ' + escape + ' in string',
    });
  }
});

test('json.is_valid checks syntax before Rego number conversion', () => {
  assert.equal(isValid('{"a": [1e40000]}'), true);
  assert.equal(isValid(false), false);
  assert.equal(unmarshal('json.unmarshal', '{"a": 1e40000, "a": 9007199254740993}').get('a').text,
    '9007199254740993');
  for (const [text, message] of [
    ['1e30103', 'number too big'],
    ['1e-30104', 'number too big'],
    ['1e2147483648', 'invalid float'],
  ]) {
    assert.throws(() => unmarshal('json.unmarshal', text), {
      code: 'eval_builtin_error',
      message: 'json.unmarshal: invalid number: ' + message,
    });
  }
  assert.equal(unmarshal('json.unmarshal', '1e30102').text, '1e30102');
  assert.equal(unmarshal('json.unmarshal', '1e-30103').text, '1e-30103');
});

test('json.unmarshal matches Go’s rounding at the binary exponent limit', () => {
  // The exact lower midpoint is rounded below the limit by Go's power-of-five calculation.
  const midpoint = ((1n << 65n) - 1n) * 5n ** 100066n;
  assert.throws(() => unmarshal('json.unmarshal', `${midpoint}e-100066`), {
    code: 'eval_builtin_error',
    message: 'json.unmarshal: invalid number: number too big',
  });
});

test('json.is_valid and json.unmarshal enforce Go’s nesting limit', () => {
  const valid = '['.repeat(10000) + ']'.repeat(10000);
  assert.equal(isValid(valid), true);
  assert.equal(isValid('[' + valid + ']'), false);
  assert.throws(() => unmarshal('json.unmarshal', '[' + valid + ']'), {
    code: 'eval_builtin_error',
    message: 'json.unmarshal: exceeded max depth',
  });
});
