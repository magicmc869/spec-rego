import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

function sprintf(pattern, args) {
  const result = rego({ query: `sprintf(${JSON.stringify(pattern)}, ${args}, x)` });
  return JSON.parse(result)[0].bindings.x;
}

// Expected strings captured from OPA v1.23.0.
test('rounds binary64 values to even, including hex and subnormal formats', () => {
  assert.equal(sprintf('%.0f %.0f %.2f %.0x %b', '[2.5, 3.5, 2.675, 1.5, 5e-324]'), '2 4 2.67 0x1p+01 1p-1074');
  assert.equal(sprintf('%.130f', '[0.5]'), '0.5' + '0'.repeat(129));
});

test('combines alternate byte formatting with ASCII and raw quotes', () => {
  const expected = '0xc3 0xa9|0xe6|"\\u00e9\\U0001f600"|`x\ty`';
  assert.equal(sprintf('%# x|%#.1x|%+q|%#q', '["é", "日", "é😀", "x\\ty"]'), expected);
});

test('uses big.Int formatting for integers outside the signed 64-bit range', () => {
  const args = '[9223372036854775808, 9223372036854775808, -123456789012345678901234567890]';
  const expected = '0x8000000000000000|+9223372036854775808|' +
    '%!w(*big.Int=&big.Int{neg:00000000000true, abs:big.nat{ 0xc373e0ee4e3f0ad2,     0x18ee90ff6}})';
  assert.equal(sprintf('%#015x|%+v|%# 015.3w', args), expected);
});

test('keeps consuming indexed arguments after bad-index diagnostics', () => {
  const expected = '%!s(BADINDEX)|%!d(BADINDEX)|abc|%!s(int64=3)';
  assert.equal(sprintf('%[0]*s|%[2]2d|%.[3]*[2]s|%s', '[2, "abcd", 3]'), expected);
});
