import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

function replace(text, pattern, template) {
  const args = [text, pattern, template].map((value) => JSON.stringify(value));
  const query = `regex.replace(${args.join(', ')}, out)`;
  return JSON.parse(rego({ query, strict: true }))[0].bindings.out;
}

test('a repeated name expands to its first participating capture', () => {
  const pattern = '(?<x>a)?(?P<x>b)';
  assert.equal(replace('b ab', pattern, '<$x>'), '<b> <a>');
  assert.equal(replace('b', '(?<x>a*)(?<x>b)', '<$x>'), '<>');
});

test('unbraced references consume Unicode letters and decimal digits', () => {
  assert.equal(replace('a', '(?<x>a)', '$x𐐀/$x٣/$x²/${x}𐐀'), '//a²/a𐐀');
});

test('empty matches advance by a code point and skip the end of a nonempty match', () => {
  assert.equal(replace('a😀a', 'a*', '_'), '_😀_');
  assert.equal(replace('a😀a', '', '_'), '_a_😀_a_');
});
