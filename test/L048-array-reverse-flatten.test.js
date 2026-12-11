import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

// Expected results preserve the exact number spellings from OPA v1.23.0.
test('reverse changes only the outer order and preserves the original operand', () => {
  const input = '[false,[3,1],900719925474099312345,1.00,1e0,false]';
  const query = 'array.reverse(input, out); input';
  const reversed = '[false,1e0,1.00,900719925474099312345,[3,1],false]';
  assert.equal(rego({ query, input }),
    `[{"bindings":{"out":${reversed}},"expressions":[{"text":"array.reverse(input, out)","value":true},`
    + `{"text":"input","value":${input}}]}]`);
});

const flattenCases = [
  ['expands one level and preserves arrays inside objects', 'array.flatten(input)',
    '[[],[[],[2],1.00],{"items":[3]},null,[],[false,1e0]]', '[[],[2],1.00,{"items":[3]},null,false,1e0]'],
  ['preserves sets containing arrays', 'array.flatten([{[2],[1]}, [[3]], []])', undefined, '[[[1],[2]],[3]]'],
];

for (const [name, query, input, value] of flattenCases) {
  test(name, () => {
    assert.equal(rego({ query, input }), `[{"expressions":[{"text":${JSON.stringify(query)},"value":${value}}]}]`);
  });
}

test('flatten binds an empty array when every immediate array is empty', () => {
  const query = 'array.flatten([[],[],[]], out)';
  assert.equal(rego({ query }),
    `[{"bindings":{"out":[]},"expressions":[{"text":${JSON.stringify(query)},"value":true}]}]`);
});

const wrongOperands = [
  ['array.reverse(input)', '"abc"', 'array.reverse: operand 1 must be array but got string'],
  ['array.flatten(input)', 'null', 'array.flatten: operand 1 must be array but got null'],
];

for (const [query, input, message] of wrongOperands) {
  test(message, () => {
    assert.throws(() => rego({ query, input, strict: true }), { code: 'eval_type_error', message });
  });
}

test('flatten is undefined for a wrong operand in default mode', () => {
  assert.equal(rego({ query: 'array.flatten(input)', input: 'false' }), '[]');
});

test('reverse is undefined for a missing operand in strict mode', () => {
  assert.equal(rego({ query: 'array.reverse(input.missing)', input: '{}', strict: true }), '[]');
});
