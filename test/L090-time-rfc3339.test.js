import assert from 'node:assert/strict';
import test from 'node:test';
import { civilOf } from '../src/builtins/time-rfc3339.js';

test('civilOf borrows a day for a negative nanosecond', () => {
  assert.deepEqual(civilOf(-1n), {
    year: 1969, month: 12, day: 31, hour: 23, minute: 59, second: 59,
    nanos: 999_999_999, weekday: 3, yday: 365,
  });
});

test('civilOf counts leap days in the UTC calendar', () => {
  assert.deepEqual(civilOf(951_782_400_000_000_001n), {
    year: 2000, month: 2, day: 29, hour: 0, minute: 0, second: 0,
    nanos: 1, weekday: 2, yday: 60,
  });
});

test('civilOf retains nanosecond precision at the signed 64-bit boundaries', () => {
  assert.deepEqual(civilOf(-9_223_372_036_854_775_808n), {
    year: 1677, month: 9, day: 21, hour: 0, minute: 12, second: 43,
    nanos: 145_224_192, weekday: 2, yday: 264,
  });
  assert.deepEqual(civilOf(9_223_372_036_854_775_807n), {
    year: 2262, month: 4, day: 11, hour: 23, minute: 47, second: 16,
    nanos: 854_775_807, weekday: 5, yday: 101,
  });
});
