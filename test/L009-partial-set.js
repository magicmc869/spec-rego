import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

const policy = (rules) => `package sample\n${rules}`;
const query = 'data.sample.p';
const result = (value, text = query) => [{ expressions: [{ text, value }] }];

// Expectations were checked against OPA v1.23.0.
test('enumerates the body and the head and deduplicates their results', () => {
  const modules = [policy('p contains input.rows[i][j] if input.enabled[i]')];
  const input = '{"rows":[[false,0],[9],[null,3,3]],"enabled":[true,false,true]}';
  assert.equal(rego({ modules, input, query }), JSON.stringify(result([null, false, 0, 3])));
});

test('skips undefined heads and keeps false members', () => {
  const modules = [policy('p contains input.rows[i].value if input.rows[i]')];
  const input = '{"rows":[{},{"value":false},{"value":null}]}';
  assert.equal(rego({ modules, input, query }), JSON.stringify(result([null, false])));
});

test('scopes bindings separately for each definition', () => {
  const modules = [policy('p contains i if input.left[i]\np contains i if input.right[i]')];
  const input = '{"left":[true,false],"right":[false,true]}';
  const text = 'data.sample.p[i]';
  const expected = [0, 1].map((i) => ({ bindings: { i }, expressions: [{ text, value: i }] }));
  assert.equal(rego({ modules, input, query: text }), JSON.stringify(expected));
});

test('preserves the first spelling of equal composite members', () => {
  const modules = [policy('p contains input.first\np contains input.second')];
  const input = '{"first":{"nested":[1.00,null]},"second":{"nested":[1,null]}}';
  const expected = '[{"expressions":[{"text":"data.sample.p","value":[{"nested":[1.00,null]}]}]}]';
  assert.equal(rego({ modules, input, query }), expected);
});

test('returns an empty set on repeated reads when no definition yields a member', () => {
  const modules = [policy('p contains input.missing\np contains true if false')];
  const expressions = [{ text: query, value: [] }, { text: query, value: [] }];
  assert.equal(rego({ modules, query: `${query}; ${query}` }), JSON.stringify([{ expressions }]));
});

test('preserves definition order by filename and uses the requested ground key', () => {
  const modules = Array.from({ length: 11 }, () => policy(''));
  modules[2] = policy('p contains 1');
  modules[10] = policy('p contains 1.00');
  const expected = '[{"expressions":[{"text":"data.sample.p","value":[1.00]},' +
    '{"text":"data.sample.p[1e0]","value":1e0}]}]';
  assert.equal(rego({ modules, query: `${query}; ${query}[1e0]` }), expected);
});

test('iterates all definitions of one partial set while populating another', () => {
  const modules = [policy(`source contains input[i]
source contains {"id":"fixed"}
p contains source[j].id
p contains "seed"`)];
  const input = '[{"id":"z"},{"id":"a"},{"id":"a"},{}]';
  assert.equal(rego({ modules, input, query }), JSON.stringify(result(['a', 'fixed', 'seed', 'z'])));
});

test('walks a ref through a composite set member', () => {
  const modules = [policy('p contains input.rows[i]')];
  const input = '{"rows":[["a",1],["b",2]],"key":["b",2]}';
  const text = `${query}[input.key][0]`;
  assert.equal(rego({ modules, input, query: text }), JSON.stringify(result('b', text)));
});

test('rejects an else clause on a contains rule', () => {
  const modules = [policy('p contains "one" if false else := "two" if true')];
  assert.throws(() => rego({ modules, query }), { name: 'RegoError', code: 'rego_parse_error' });
});
