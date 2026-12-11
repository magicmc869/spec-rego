import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

// Exact result spellings and error messages from the OPA v1.23.0 CLI.
const halfUlp = '5.42101086242752217003726400434970855712890625e-20';
const oddMantissa = '1.000000000000000000108420217248550443400745280086994171142578125';

const valueCases = [
  ['rounds operands and results at binary precision',
    '[0.1 + 0.2, 0.3 - 0.2, 0.1 * 0.1, 1 / 3]',
    '[0.3,0.10000000000000000001,0.010000000000000000001,0.33333333333333333334]'],
  ['rounds midpoint ties to even', `[1 + ${halfUlp}, ${oddMantissa} + ${halfUlp}]`,
    '[1,1.0000000000000000002]'],
  ['uses the exponent cutoffs only for fractional float results',
    '[1 / 10000, 1 / 100000, 100000.125 / 1, 1000000.125 / 1, 1000000.0 / 1]',
    '[0.0001,1e-05,100000.125,1.000000125e+06,1000000]'],
  ['preserves signed zero on the floating path',
    '[-0 / 2, 0 / -2, -0 * 0.5, 0 * -0.5, -0 / -2]', '[-0,-0,-0,-0,0]'],
  ['feeds the printed fraction into the next builtin', '(1 / 3) * 3 - 1', '0'],
  ['feeds the rounded integer into the next builtin',
    '(18446744073709551617 / 1) + 1', '18446744073709551617'],
  ['handles a remainder divisor with a zero low word and keeps the dividend sign',
    '[10 % 18446744073709551616, -25.00 % -1.2e1, 25 % -12]', '[10,-1,1]'],
  ['keeps integer arithmetic exact across different decimal spellings',
    '[1844674407370955161600.0000 + 1e2, -18446744073709551616 * 1000, 1844674407370955161600.0 - 1e2]',
    '[1844674407370955161700,-18446744073709551616000,1844674407370955161500]'],
  ['compares composite set elements by value and keeps the surviving spelling',
    '{[1.0], {"k": 2.0}, {3}, 2.50} - {[1], {"k": 2}, {3.0}}', '[2.50]'],
  ['applies unary minus on a ref', '-input.x', '123456789012345678901234567890',
    '{"x":-123456789012345678901234567890}'],
  ['handles exponents below the float64 range', '(1e-400 * 1e-400) / 1e-400', '1e-400'],
];

for (const [name, query, value, input] of valueCases) {
  test(name, () => {
    assert.equal(rego({ query, input }), `[{"expressions":[{"text":${JSON.stringify(query)},"value":${value}}]}]`);
  });
}

const errorCases = [
  ['input % 0', '0.01', 'eval_builtin_error', 'rem: modulo on floating-point number'],
  ['1 / input', '-0.000e-99', 'eval_builtin_error', 'div: divide by zero'],
  ['minus(input.a, input.b)', '{"a":null,"b":"bad"}', 'eval_type_error',
    'minus: operand 1 must be one of {number, set} but got null'],
  ['minus({1}, input)', 'false', 'eval_type_error', 'minus: operand 2 must be number but got boolean'],
];

for (const [query, input, code, message] of errorCases) {
  test(message, () => {
    assert.throws(() => rego({ query, input, strict: true }), { code, message });
  });
}

test('binds the exact quotient in an output argument', () => {
  const query = 'div(input.x, input.y, out)';
  const bindings = '{"out":0.33333333333333333334}';
  assert.equal(rego({ query, input: '{"x":1,"y":3}' }),
    `[{"bindings":${bindings},"expressions":[{"text":${JSON.stringify(query)},"value":true}]}]`);
});

test('a builtin error is undefined in nonstrict mode', () => {
  assert.equal(rego({ query: 'input % 0', input: '0.01' }), '[]');
});

test('an undefined operand does not invoke the builtin in strict mode', () => {
  assert.equal(rego({ query: 'input.missing / 0', input: '{}', strict: true }), '[]');
});
