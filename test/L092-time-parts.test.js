import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

function clock(input, strict = true) {
  const result = JSON.parse(rego({ query: 'time.clock(input)', input, strict }));
  return result[0]?.expressions[0].value;
}

const TIMESTAMP_ERROR = { code: 'eval_builtin_error', message: 'time.clock: timestamp too big' };

test('fractional timestamps use Go significand rounding before the integer check', () => {
  assert.deepEqual(clock('999999999.99999999999'), [0, 0, 1]);
  assert.throws(() => clock('999999999.9999999999'), TIMESTAMP_ERROR);
  assert.deepEqual(clock('-0.99999999999999999998'), [23, 59, 59]);
});

test('rounding ties at the signed range boundaries', () => {
  assert.deepEqual(clock('9223372036854775807.25'), [23, 47, 16]);
  assert.throws(() => clock('9223372036854775807.26'), TIMESTAMP_ERROR);
  assert.deepEqual(clock('-9223372036854775808.5'), [0, 12, 43]);
  assert.throws(() => clock('-9223372036854775808.51'), TIMESTAMP_ERROR);
});

test('the optional layout is checked before converting the timestamp', () => {
  assert.deepEqual(clock('[999999999.99999999999,"UTC","unused",null]'), [0, 0, 1]);
  assert.throws(() => clock('[9223372036854775808,"",1]'), {
    code: 'eval_type_error',
    message: 'time.clock: operand 1 must be string but got number',
  });
  assert.equal(clock('[9223372036854775808,"",1]', false), undefined);
});
