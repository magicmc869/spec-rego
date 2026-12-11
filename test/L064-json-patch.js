import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const results = [
  {
    title: 'array lookup after removal uses OPA’s original index for an untouched slot',
    doc: '[0, 1, 2]',
    patch: '[{"op":"remove","path":"0"},{"op":"copy","from":"0","path":"-"}]',
    value: [0, 2, 0],
  },
  {
    title: 'a modified composite set member is addressed by its new value',
    doc: '{[1], [2]}',
    patch: '[{"op":"add","path":[[1],1],"value":2},{"op":"add","path":[[1,2],"-"],"value":3}]',
    value: [[1, 2, 3], [2]],
  },
  {
    title: 'copy captures the subtree at the time of the operation',
    doc: '{"a":{"x":0}}',
    patch: '[{"op":"copy","from":"a","path":"b"},{"op":"replace","path":"a/x","value":1}]',
    value: { a: { x: 1 }, b: { x: 0 } },
  },
  {
    title: 'array path segments preserve escapes while string pointers decode them',
    doc: '{}',
    patch: '[{"op":"add","path":["~1"],"value":1},{"op":"add","path":"///~01","value":2}]',
    value: { '~1': 2 },
  },
  {
    title: 'an integral decimal number can index an array',
    doc: '[1, 2]',
    patch: '[{"op":"replace","path":[1.0],"value":0}]',
    value: [1, 0],
  },
];

for (const { title, doc, patch, value } of results) {
  test(title, () => {
    const query = `json.patch(${doc}, ${patch}, x)`;
    assert.deepEqual(JSON.parse(rego({ query, strict: true })).map((row) => row.bindings.x), [value]);
  });
}

test('patching deeply nested input does not depend on the JavaScript stack', () => {
  const depth = 6500;
  const prefix = '['.repeat(depth);
  const suffix = ']'.repeat(depth);
  const path = '/0'.repeat(depth);
  const input = `{"doc":${prefix}1${suffix},"path":"${path}"}`;
  const query = 'json.patch(input.doc, [{"op":"replace","path":input.path,"value":2}], x)';
  assert.ok(rego({ input, query }).startsWith(`[{"bindings":{"x":${prefix}2${suffix}}`));
});

const errors = [
  {
    title: 'a deleted composite keeps its own path error until reinserted',
    doc: '{"a":[1]}',
    patch: '[{"op":"remove","path":"a"},{"op":"add","path":"a/-","value":2}]',
    message: 'cannot unfold the already deleted composite node for key "a"',
  },
  {
    title: 'replace checks the target before requiring the value',
    doc: '{"a":1}',
    patch: '[{"op":"replace","path":"b"}]',
    message: 'cannot delete child key "b" that does not exist',
  },
  {
    title: 'a string index with a decimal point can fail the leading zero check',
    doc: '[0]',
    patch: '[{"op":"add","path":"/0.0","value":1}]',
    message: 'leading zeros are not allowed in JSON paths',
  },
];

for (const { title, doc, patch, message } of errors) {
  test(title, () => {
    const query = `json.patch(${doc}, ${patch}, x)`;
    assert.equal(rego({ query }), '[]');
    assert.throws(() => rego({ query, strict: true }), {
      code: 'eval_builtin_error',
      message: `json.patch: ${message}`,
    });
  });
}
