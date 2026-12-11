import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

// Result values keep the exact JSON spelling returned by OPA v1.23.0.
const valueCases = [
  ['compares large numbers exactly', 'max(input)', '9.0071992547409931234567891e25',
    '[90071992547409931234567890, 9.0071992547409931234567891e25, 90071992547409931234567889]'],
  ['max keeps the last equal array element', 'max([1, 1.0])', '1.0'],
  ['min keeps the last equal object in an array', 'min([{"a":1},{"a":1.00}])', '{"a":1.00}'],
  ['keeps the stored set element', 'max({1.0, 1})', '1.0'],
  ['returns a null element', 'max([null])', 'null'],
  ['orders nested sets with mixed element types', 'max({{1, 2}, {1}, {"z": 0}, [9]})', '[1,2]'],
  ['orders objects by keys then values', 'min([{2: [0]}, {1: [9]}, {1: [8]}])', '{"1":[8]}'],
  ['orders strings by code point', 'max(input)', '"\u{10000}"', '["\u{10000}","\uE000"]'],
  ['keeps the last equal comprehension element', 'max([x | x = input[_]])', '1.0', '[1, 1.0, 0]'],
  ['negates a false extrema value', 'not max([false])', 'true'],
  ['negates an undefined extrema value', 'not min([])', 'true'],
];

for (const [name, query, value, input] of valueCases) {
  test(name, () => {
    const expected = `[{"expressions":[{"text":${JSON.stringify(query)},"value":${value}}]}]`;
    assert.equal(rego({ query, input }), expected);
  });
}

test('binds false as an explicit output', () => {
  const query = 'min([false, true], x)';
  assert.equal(rego({ query }), JSON.stringify([{ bindings: { x: false }, expressions: [{ text: query, value: true }] }]));
});

for (const query of ['max([], x)', 'min(set(), x)']) {
  test(`${query} is undefined in strict mode`, () => {
    assert.equal(rego({ query, strict: true }), '[]');
  });
}

for (const [name, input, type] of [['max', '{}', 'object'], ['min', 'false', 'boolean']]) {
  test(`${name} reports a ${type} operand in strict mode`, () => {
    assert.throws(() => rego({ query: `${name}(input)`, input, strict: true }), {
      name: 'RegoError',
      code: 'eval_type_error',
      message: `${name}: operand 1 must be one of {set, array} but got ${type}`,
    });
  });
}

test('min with a wrong operand is undefined in default mode', () => {
  assert.equal(rego({ query: 'min(input)', input: 'false' }), '[]');
});

test('negation fails when the output argument matches false', () => {
  assert.equal(rego({ query: 'not min([false], false)' }), '[]');
});

test('negation propagates strict operand errors', () => {
  assert.throws(() => rego({ query: 'not min(input)', input: 'true', strict: true }), {
    name: 'RegoError',
    code: 'eval_type_error',
    message: 'min: operand 1 must be one of {set, array} but got boolean',
  });
});
