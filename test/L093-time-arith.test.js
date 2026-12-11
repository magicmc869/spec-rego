import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

function evaluate(query) {
  return JSON.parse(rego({ query, strict: true }))[0].expressions[0].value;
}

test('time.add_date preserves Go calendar overflow for signed 64-bit offsets', () => {
  assert.equal(evaluate('time.add_date(0, 0, 0, 144115188075855873)'), 86_400_000_000_000);
  assert.equal(evaluate('time.add_date(0, 0, 0, 9223372036854775807)'), -86_400_000_000_000);
});

test('date offsets and timestamps use different operand conversions', () => {
  assert.equal(evaluate('time.add_date(0.999999999999999999999, 0, 0, 0)'), 1);
  assert.throws(() => evaluate('time.add_date(0, 1e0, 0, 0)'), {
    code: 'eval_type_error',
    message: 'time.add_date: operand 2 must be integer number but got floating-point number',
  });
});

test('time.diff uses Go decimal rounding at a 64-bit significand midpoint', () => {
  const midpoint = '1.0000000000000000000542101086242752217003726400434970855712890625';
  assert.throws(() => evaluate(`time.diff(${midpoint}, 0)`), {
    code: 'eval_builtin_error',
    message: 'time.diff: timestamp too big',
  });
});
