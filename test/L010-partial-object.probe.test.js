import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

const policy = (rules) => `package probe\n${rules}`;

function evaluate(rules, query, input, strict = false) {
  return JSON.parse(rego({ modules: [policy(rules)], query, input, strict }));
}

function values(rows) {
  return rows.map(({ expressions }) => expressions.map(({ value }) => value));
}

test('a head reference binds variables used earlier in a computed key', () => {
  const rows = evaluate(
    'p[[i,input.rows[i].key]] := input.rows[i].value',
    'data.probe.p',
    '{"rows":[{"key":"α","value":null},{"key":false,"value":9007199254740993}]}',
  );
  assert.equal(rows[0].expressions[0].value['[0,"α"]'], null);
  assert.match(rego({
    modules: [policy('p[[i,input.rows[i].key]] := input.rows[i].value')],
    query: 'data.probe.p[[1,false]]',
    input: '{"rows":[{},{"key":false,"value":9007199254740993}]}',
  }), /"value":9007199254740993\}/);
});

test('a head value can supply bindings needed by the key and body', () => {
  const rows = evaluate(
    'p[[i]] := input.rows[i].value if i',
    'data.probe.p',
    '{"rows":[{"value":false},{"value":null}]}',
  );
  assert.deepEqual(values(rows), [[{ '[0]': false, '[1]': null }]]);
});

test('a head binder makes an earlier equality safe', () => {
  const rows = evaluate(
    'p[k] := input.rows[i].key if { k = j; j = i }',
    'data.probe.p[0]; data.probe.p',
    '{"rows":[{"key":"a"},{"key":"b"}]}',
  );
  assert.deepEqual(values(rows), [['a', { 0: 'a', 1: 'b' }]]);
});

test('references in the head of another reference can bind collection elements', () => {
  const rows = evaluate(
    'p[input.rows[[i,input.rows[i].key][0]].key] := i',
    'data.probe.p',
    '{"rows":[{"key":"a"},{"key":"b"}]}',
  );
  assert.deepEqual(values(rows), [[{ a: 0, b: 1 }]]);
});

const overlap = 'p[k] := input.top[k]\np.same[k] := input.nested[k]';
const input = '{"top":{"left":3,"same":{"top":true}},"nested":{"child":[null]}}';
const keyConflict = { name: 'RegoError', code: 'eval_conflict_error', message: 'object keys must be unique' };

test('only matching descendant contributions conflict with a parent value', () => {
  for (const strict of [false, true]) {
    for (const query of ['data.probe.p', 'data.probe.p.same', 'data.probe.p.same.child[99]']) {
      assert.throws(() => evaluate(overlap, query, input, strict), keyConflict);
    }
    assert.deepEqual(values(evaluate(overlap, 'data.probe.p.same.top', input, strict)), [[true]]);
    assert.deepEqual(evaluate(overlap, 'data.probe.p.same.missing', input, strict), []);
  }
});

test('nested partial objects contribute only when they produce an entry', () => {
  const rules = 'p[k] := input.top[k]\np.other[k] := input.nested[k]\np.empty[k] := input.missing[k]';
  const rows = evaluate(rules, 'data.probe.p.other.child[0]; data.probe.p', input);
  assert.deepEqual(values(rows), [[null, { left: 3, same: { top: true }, other: { child: [null] } }]]);
  assert.deepEqual(evaluate(rules, 'data.probe.p.empty', input), []);
});

test('equivalent numeric ancestor keys merge descendant paths', () => {
  const rows = evaluate(
    'p[k] := input.top[k]\np[1][k] := input.nested[k]\np[1.0].deep[k] := input.nested[k]',
    'data.probe.p[1]; data.probe.p[1.0]',
    input,
  );
  const expected = { child: [null], deep: { child: [null] } };
  assert.deepEqual(values(rows), [[expected, expected]]);
});

test('scoped nested lookups reuse the first successful numeric spelling', () => {
  const exact = rego({
    modules: [policy('p[k] := input.top[k]\np.other[k] := k if input.rows[k]')],
    query: 'data.probe.p.other[1.0]; data.probe.p.other[1]',
    input: '{"top":{"a":null},"rows":[true,true]}',
  });
  assert.equal(exact, '[{"expressions":[{"text":"data.probe.p.other[1.0]","value":1.0},'
    + '{"text":"data.probe.p.other[1]","value":1.0}]}]');
});

test('repeated variables restrict both segments of a nested lookup', () => {
  const rules = 'p[k] := input.top[k]\np.same.child[k] := input.nested[k]';
  const args = '{"top":{"same":{"top":true}},"nested":{"unrelated":123}}';
  assert.deepEqual(evaluate(rules, 'data.probe.p.same[k][k]', args), []);
});
