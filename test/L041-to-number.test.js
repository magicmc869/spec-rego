import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

// Values and errors checked against OPA v1.23.0.
const valueCases = [
  ['keeps exact JSON number spellings',
    '[to_number("0.000"), to_number("-0E+2"), to_number("1.23456789012345678901234567890e+10"), to_number("1e-30103")]',
    '[0.000,-0E+2,1.23456789012345678901234567890e+10,1e-30103]'],
  ['formats Go float spellings accepted by to_number',
    '[format_int(to_number("+0123"), 10), format_int(to_number("1_0.9"), 10), ' +
      'format_int(to_number("-.0"), 10), format_int(to_number("0X_1.Fp+2"), 16)]',
    '["123","10","0","7"]'],
  ['unifies a hexadecimal float with its exact decimal value',
    'to_number("0x1.8p-3", 0.1875)', 'true'],
  ['rounds decimal operands before truncating',
    '[format_int(18446744073709551617, 10), format_int(18446744073709551617.0, 10), ' +
      'format_int(18446744073709551619.0, 10), format_int(-0.9999999999999999999999, 10)]',
    '["18446744073709551617","18446744073709551616","18446744073709551620","-1"]'],
  ['accepts a hexadecimal power near the float64 limit',
    'format_int(to_number("0x1p1023"), 16)', `"8${'0'.repeat(255)}"`],
];

for (const [name, query, value] of valueCases) {
  test(name, () => {
    assert.equal(rego({ query, strict: true }), `[{"expressions":[{"text":${JSON.stringify(query)},"value":${value}}]}]`);
  });
}

const errorCases = [
  ['format_int(17, 1e1)', 'eval_type_error', 'format_int: operand 2 must be one of {2, 8, 10, 16}'],
  ['format_int(17, 10.0)', 'eval_type_error', 'format_int: operand 2 must be one of {2, 8, 10, 16}'],
  ['format_int(17, to_number("+10"))', 'eval_type_error', 'format_int: operand 2 must be one of {2, 8, 10, 16}'],
  ['to_number("+-InFiNiTy")', 'eval_type_error', 'to_number: operand 1 must be valid number string but got string'],
  ['to_number("İNF")', 'eval_type_error', 'to_number: operand 1 must be valid number string but got string'],
  ['to_number(input)', 'eval_builtin_error',
    String.raw`to_number: strconv.ParseFloat: parsing "1\x00\a\t\n\u00a0\"": invalid syntax`,
    JSON.stringify('1\x00\x07\t\n\u00a0"')],
  ['to_number("0x_.8p2")', 'eval_builtin_error', 'to_number: strconv.ParseFloat: parsing "0x_.8p2": invalid syntax'],
  ['to_number("0x1.fffffffffffff8p1023")', 'eval_builtin_error',
    'to_number: strconv.ParseFloat: parsing "0x1.fffffffffffff8p1023": value out of range'],
  ['to_number("1e-30104")', 'eval_builtin_error', 'to_number: invalid number: number too big'],
  ['to_number("1e-9223372036854775809")', 'eval_builtin_error', 'to_number: invalid number: invalid float'],
];

for (const [query, code, message, input] of errorCases) {
  test(query, () => {
    assert.throws(() => rego({ query, input, strict: true }), { code, message });
  });
}

test('invalid float syntax leaves a nonstrict call undefined', () => {
  assert.equal(rego({ query: 'to_number("0x1p")' }), '[]');
});

test('float64 validation uses the bounded exponent for long numeric strings', () => {
  const values = [
    `1${'0'.repeat(12000)}e-100000`,
    `0x1${'0'.repeat(3000)}p-100000`,
  ];
  for (const value of values) {
    assert.throws(() => rego({ query: 'to_number(input)', input: JSON.stringify(value), strict: true }), {
      code: 'eval_builtin_error',
      message: `to_number: strconv.ParseFloat: parsing "${value}": value out of range`,
    });
  }
});
