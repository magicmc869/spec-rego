import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

test('an active right-hand repetition changes which side is tried first', () => {
  const query = 'regex.globs_match(".a*.", "c*nb*", answer)';
  const [result] = JSON.parse(rego({ query }));
  assert.equal(result.bindings.answer, false);
});

test('a malformed glob formats percent directives and reports a code point offset', () => {
  const query = 'regex.globs_match("🚀%s]", "", answer)';
  assert.equal(rego({ query }), '[]');
  assert.throws(() => rego({ query, strict: true }), {
    code: 'eval_builtin_error',
    message: "regex.globs_match: input:🚀the input provided is invalid], pos:4, set-close ']' with no preceding '[': %!w(MISSING)",
  });
});
