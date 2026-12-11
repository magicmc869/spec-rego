import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

test('object.subset counts matching array elements when the second argument is a set', () => {
  const cases = [
    ['[1, 1], {1, 2}', true],
    ['[1, 2], {1, 3}', false],
    ['[], set()', false],
    ['[1], set()', true],
    ['{"a": [1, 1]}, {"a": {1, 2}}', false],
  ];
  for (const [operands, expected] of cases) {
    const query = `object.subset(${operands}, result)`;
    assert.equal(JSON.parse(rego({ query }))[0].bindings.result, expected, query);
  }
});
