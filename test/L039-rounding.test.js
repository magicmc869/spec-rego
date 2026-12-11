import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

// Result text and errors checked against the OPA v1.23.0 CLI.
const cases = [
  ['uses shortest decimal text for abs and exact binary integers for rounding',
    '[abs(1e30), ceil(1e30), floor(1e30), round(1e30)]',
    '[1000000000000000000000000000000,1000000000000000000024696061952,' +
    '1000000000000000000024696061952,1000000000000000000024696061952]'],
  ['rounds the addition of one half before truncation',
    '[round(0.49999999999999999995), round(0.49999999999999999996), round(-0.49999999999999999997)]', '[0,1,-1]'],
  ['rounds binary midpoint ties at the 64-bit mantissa boundary',
    '[round(9223372036854775809), round(-9223372036854775809), round(9223372036854775808)]',
    '[9223372036854775810,-9223372036854775810,9223372036854775808]'],
  ['rounds up and down below the float64 range',
    '[ceil(-1e-400), floor(-1e-400), ceil(1e-400), floor(1e-400)]', '[0,-1,1,0]'],
  ['returns positive zero', '[abs(-0.00e-300), ceil(-0.0), floor(-0), round(-0.25)]', '[0,0,0,0]'],
  ['formats fractional magnitudes', '[abs(-1e-400), abs(-1000000.125), abs(-17.2500)]', '[1e-400,1.000000125e+06,17.25]'],
  ['floors the domain expression from the public every example', 'floor(13.37)', '13'],
];

for (const [name, query, value] of cases) {
  test(name, () => {
    assert.equal(rego({ query }), `[{"expressions":[{"text":${JSON.stringify(query)},"value":${value}}]}]`);
  });
}

test('binds the exact rounded integer in an output argument', () => {
  const query = 'floor(input, out)';
  assert.equal(rego({ query, input: '1e30' }),
    '[{"bindings":{"out":1000000000000000000024696061952},"expressions":[{"text":"floor(input, out)","value":true}]}]');
});

test('negates a call with a bound output and requires its arguments to be defined', () => {
  const query = 'not abs(-5, input.expected)';
  assert.equal(rego({ query, input: '{"expected":4}' }),
    '[{"expressions":[{"text":"not abs(-5, input.expected)","value":true}]}]');
  assert.equal(rego({ query, input: '{"expected":5}' }), '[]');
  assert.equal(rego({ query, input: '{}' }), '[]');
  assert.equal(rego({ query: 'not abs(input, 4)' }), '[]');
});

for (const name of ['abs', 'ceil', 'floor', 'round']) {
  test(`${name} reports a wrong runtime operand only in strict mode`, () => {
    const options = { query: `${name}(input)`, input: 'false' };
    assert.throws(() => rego({ ...options, strict: true }), {
      code: 'eval_type_error',
      message: `${name}: operand 1 must be number but got boolean`,
    });
    assert.equal(rego(options), '[]');
  });
}
