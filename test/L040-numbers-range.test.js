import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

const hugeInteger = `1${'0'.repeat(100_000)}`;
const valueCases = [
  ['normalizes integer spellings', 'numbers.range(-0.0e+3, 2.00e0)', '[0,1,2]'],
  ['keeps adjacent large endpoints distinct',
    'numbers.range(18446744073709551617.00, 18446744073709551619e0)',
    '[18446744073709551617,18446744073709551618,18446744073709551619]'],
  ['generates descending stepped ranges across zero', 'numbers.range_step(3, -4, 2.0)', '[3,1,-1,-3]'],
  ['includes a reachable descending endpoint', 'numbers.range_step(3, -3, 2)', '[3,1,-1,-3]'],
  ['accepts a step beyond machine integer precision',
    'numbers.range_step(0, -200000000000000000002, 1.00000000000000000001e20)',
    '[0,-100000000000000000001,-200000000000000000002]'],
  ['returns the start when the step overshoots', 'numbers.range_step(-2, 0, 10)', '[-2]'],
  ['returns one value for equal bounds', 'numbers.range_step(-1.0, -1e0, 9)', '[-1]'],
  ['accepts a long integer spelled as a decimal', 'numbers.range(input, input)', `[${hugeInteger}]`, `${hugeInteger}.0`],
];

for (const [name, query, value, input] of valueCases) {
  test(name, () => {
    assert.equal(rego({ query, input, strict: true }),
      `[{"expressions":[{"text":${JSON.stringify(query)},"value":${value}}]}]`);
  });
}

const errorCases = [
  ['numbers.range(input, 2)', '1.0000000000000000000000001',
    'eval_type_error', 'numbers.range: operand 1 must be integer number but got floating-point number'],
  ['numbers.range_step(1, input.end, input.step)', '{"end":"2","step":-1}',
    'eval_type_error', 'numbers.range_step: operand 2 must be integer but got string'],
  ['numbers.range_step(3, 3, input)', '-0.5',
    'eval_type_error', 'numbers.range_step: operand 3 must be integer number but got floating-point number'],
  ['numbers.range_step(3, 3, input)', '-0.0e10',
    'eval_builtin_error', 'numbers.range_step: numbers.range_step: step must be a positive integer'],
];

for (const [query, input, code, message] of errorCases) {
  test(message, () => {
    assert.throws(() => rego({ query, input, strict: true }), { code, message });
    assert.equal(rego({ query, input }), '[]');
  });
}

test('binds the generated array through the output argument', () => {
  const query = 'numbers.range_step(2, -3, 2, out)';
  assert.equal(rego({ query }),
    `[{"bindings":{"out":[2,0,-2]},"expressions":[{"text":${JSON.stringify(query)},"value":true}]}]`);
});
