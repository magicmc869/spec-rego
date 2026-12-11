import assert from 'node:assert/strict';
import test from 'node:test';
import { compileRegex } from '../src/builtins/re2.js';

test('exec gives earlier alternatives priority at the same starting position', () => {
  assert.equal(compileRegex('a|ab').exec('zab')[0], 'a');
  assert.equal(compileRegex('ab|a').exec('zab')[0], 'ab');
  assert.equal(compileRegex('a+?').exec('zaaa')[0], 'a');
  assert.equal(compileRegex('(?U)a+?').exec('zaaa')[0], 'aaa');
});

test('exec keeps Go capture priority in nullable and repeated groups', () => {
  const empty = compileRegex('(|a)*').exec('a');
  assert.deepEqual([...empty], ['', '']);
  assert.deepEqual([...empty.indices], [[0, 0], [0, 0]]);
  const repeated = compileRegex('((a)?b)+').exec('abb');
  assert.deepEqual([...repeated], ['abb', 'b', 'a']);
  assert.deepEqual([...repeated.indices], [[0, 3], [2, 3], [0, 1]]);
});

test('exec returns numbered and named captures with code-unit spans', () => {
  const pattern = compileRegex('(?<same>😀)(?P<same>a)(?<optional>b)?');
  const text = '😀x😀a';
  const match = pattern.exec(text, 2);
  assert.equal(match.index, 3);
  assert.equal(match.input, text);
  assert.deepEqual([...match], ['😀a', '😀', 'a', undefined]);
  assert.deepEqual([...match.indices], [[3, 6], [3, 5], [5, 6], undefined]);
  assert.equal(match.groups.same, '😀');
  assert.deepEqual(match.indices.groups.same, [3, 5]);
  assert.equal(pattern.exec(text, 5), null);
});

test('exec evaluates anchors and ASCII boundaries against the entire subject', () => {
  assert.equal(compileRegex('^a').exec('za', 1), null);
  assert.equal(compileRegex('(?m)^a').exec('z\na', 2).index, 2);
  assert.equal(compileRegex('\\ba').exec('_a', 1), null);
  assert.equal(compileRegex('\\ba').exec('éa', 1).index, 1);
});

test('case folding includes non-ASCII equivalents introduced by classes', () => {
  assert.equal(compileRegex('(?i)^[a-z]+$').exec('ſK')[0], 'ſK');
  assert.equal(compileRegex('(?i)^\\p{ASCII}+$').exec('ſK')[0], 'ſK');
  assert.equal(compileRegex('(?i)^[[:^lower:]]$').exec('K'), null);
  assert.equal(compileRegex('(?i)^\\P{Ll}$').exec('A'), null);
});

test('failed matches with ambiguous alternatives require only one scan', () => {
  const pattern = compileRegex('^(a|aa)*b$');
  assert.equal(pattern.test('a'.repeat(12_000)), false);
});
