import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

// Expected values and messages come from the OPA v1.23.0 CLI.
const slice = 'array.slice(input.items, input.start, input.stop)';
const concat = 'array.concat(input.left, input.right)';

function captured(query, value) {
  return `[{"expressions":[{"text":${JSON.stringify(query)},"value":${value}}]}]`;
}

function sliceInput(start, stop, items = '[11,12,13]') {
  return `{"items":${items},"start":${start},"stop":${stop}}`;
}

const sliceValues = [
  ['accepts zero fractional digits within the text limit', '1.00000000000000000', '3', '[12,13]'],
  ['clamps both signed 64-bit limits', '-9223372036854775808', '9223372036854775807', '[11,12,13]'],
  ['skips stop validation at a large start', '9223372036854775807', '"invalid"', '[]'],
  ['skips stop validation at the end of an empty array', '0', '"invalid"', '[]', '[]'],
];

for (const [name, start, stop, value, items] of sliceValues) {
  test(`array.slice ${name}`, () => {
    assert.equal(rego({ query: slice, input: sliceInput(start, stop, items), strict: true }), captured(slice, value));
  });
}

const invalidIndices = [
  ['rejects overlong decimal text', '1.000000000000000000', '3', 2],
  ['rejects exponent notation', '1e0', '3', 2],
  ['rejects a fraction that would round to an integer', '1', '1.000000000000000001', 3],
  ['rejects signed 64-bit underflow', '-9223372036854775809', '3', 2],
  ['rejects signed 64-bit overflow', '1', '9223372036854775808', 3],
];

for (const [name, start, stop, position] of invalidIndices) {
  test(`array.slice ${name}`, () => {
    assert.throws(() => rego({ query: slice, input: sliceInput(start, stop), strict: true }), {
      code: 'eval_type_error',
      message: `array.slice: operand ${position} must be integer number but got floating-point number`,
    });
  });
}

test('array.slice validates stop when an empty array has a negative start', () => {
  assert.throws(() => rego({ query: slice, input: sliceInput('-1', '"invalid"', '[]'), strict: true }), {
    code: 'eval_type_error',
    message: 'array.slice: operand 3 must be number but got string',
  });
});

test('array.slice requires a defined stop even when the start equals the length', () => {
  assert.equal(rego({ query: slice, input: '{"items":[11,12,13],"start":3}', strict: true }), '[]');
});

test('array.slice is undefined for an invalid index in non-strict mode', () => {
  assert.equal(rego({ query: slice, input: sliceInput('1.5', '3') }), '[]');
});

test('array.slice matches its result against an output pattern', () => {
  const query = 'array.slice([10, 20, 30], 1, 3, [20, 30])';
  assert.equal(rego({ query, strict: true }), captured(query, 'true'));
});

test('array.concat preserves nested arrays, duplicates, and exact numeric text', () => {
  const input = '{"left":[[1.0],null],"right":[{"z":2},[1.0]]}';
  assert.equal(rego({ query: concat, input, strict: true }), captured(concat, '[[1.0],null,{"z":2},[1.0]]'));
});

test('array.concat validates the second operand when the first array is empty', () => {
  assert.throws(() => rego({ query: concat, input: '{"left":[],"right":false}', strict: true }), {
    code: 'eval_type_error',
    message: 'array.concat: operand 2 must be array but got boolean',
  });
});
