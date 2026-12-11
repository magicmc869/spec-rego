import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

function row(text, value, bindings) {
  const expressions = [{ text, value }];
  return bindings === undefined ? { expressions } : { bindings, expressions };
}

const packages = [
  'package catalog\nmissing := input.absent\ninvalid if false',
  'package catalog.a\nflag := false\nnil := null',
  'package catalog.b\nmembers contains input.absent\nitems[k] := input[k] if input[k]',
  'package catalog.empty',
];

test('materializes nested packages and keeps defined false and empty values', () => {
  const query = 'data';
  const expected = { catalog: { a: { flag: false, nil: null }, b: { items: {}, members: [] }, empty: {} } };
  assert.equal(rego({ modules: packages, query }), JSON.stringify([row(query, expected)]));
});

test('enumerates package keys and restricts a repeated key to its binding', () => {
  const modules = ['package catalog\na.a := 5\na.b := 1\nb.b := 7'];
  const query = 'data.catalog[k][k]';
  const expected = [row(query, 5, { k: 'a' }), row(query, 7, { k: 'b' })];
  assert.equal(rego({ modules, query }), JSON.stringify(expected));
});

test('dispatches through input-selected package and rule keys', () => {
  const modules = ['package catalog.east\nsize := input.size', 'package catalog.west\nsize := 2'];
  const query = 'data.catalog[input.region][input.metric]';
  const input = '{"region":"east","metric":"size","size":3}';
  assert.equal(rego({ modules, query, input }), JSON.stringify([row(query, 3)]));
  assert.equal(rego({ modules, query, input: '{"region":"north","metric":"size"}' }), '[]');
});

test('uses query-local values and keeps empty extents on repeated reads', () => {
  const modules = ['package catalog\nvalue := input.value'];
  const text = 'data.catalog';
  const query = `${text}; ${text}`;
  for (const [input, value] of [['{"value":4}', { value: 4 }], ['{}', {}]]) {
    const expressions = [...row(text, value).expressions, ...row(text, value).expressions];
    assert.equal(rego({ modules, query, input }), JSON.stringify([{ expressions }]));
  }
});

test('omits functions and the system package from the root extent', () => {
  const modules = ['package catalog\nf(x) := x\nz.n.f(x) := x', 'package system\nanswer := 9'];
  assert.equal(rego({ modules, query: 'data' }), JSON.stringify([row('data', { catalog: { z: { n: {} } } })]));
  const query = 'data.system';
  assert.equal(rego({ modules, query }), JSON.stringify([row(query, { answer: 9 })]));
});

test('combines branches with equal numeric keys and preserves the first spelling', () => {
  const modules = ['package catalog\np[1.0].x := 2\np[1].y := 3'];
  const query = 'data.catalog.p';
  const extent = { '1.0': { x: 2, y: 3 } };
  assert.equal(rego({ modules, query }), JSON.stringify([row(query, extent)]));
});

test('omits a nested extent when equal numeric keys have scalar values', () => {
  const modules = ['package catalog\np[1.0] := 2\np[1] := 2'];
  const query = 'data.catalog';
  assert.equal(rego({ modules, query }), JSON.stringify([row(query, {})]));
});

test('reports the first traversed rule conflict and permits an unrelated ground lookup', () => {
  const modules = ['package catalog\nz := 1\nz := 2\na := 3\na := 4\nhealthy := 5'];
  assert.throws(() => rego({ modules, query: 'data.catalog' }), {
    name: 'RegoError',
    code: 'eval_conflict_error',
    message: 'rule data.catalog.a produced conflicting values:\n  3 at module-0.rego:4\n  4 at module-0.rego:5',
  });
  const query = 'data.catalog.healthy';
  assert.equal(rego({ modules, query }), JSON.stringify([row(query, 5)]));
});

test('propagates partial-object key conflicts from a nested extent', () => {
  const modules = ['package catalog\np.q[k] := 1 if k := "key"\np.q[k] := 2 if k := "key"'];
  assert.throws(() => rego({ modules, query: 'data.catalog' }), {
    name: 'RegoError',
    code: 'eval_conflict_error',
    message: 'object keys must be unique',
  });
});

test('enumerates namespaces without evaluating unselected complete rules', () => {
  const modules = ['package catalog\na.ok := 1\na.bad := 2\na.bad := 3\nb.ok := 4'];
  const query = 'data.catalog[key].ok';
  const expected = [row(query, 1, { key: 'a' }), row(query, 4, { key: 'b' })];
  assert.equal(rego({ modules, query }), JSON.stringify(expected));
});

test('merges a nested namespace with base data and hides system in the root extent', () => {
  const modules = ['package catalog.nested\ndefault rule := 2', 'package system\nflag := true'];
  const data = '{"catalog":{"nested":{"base":1}},"system":{"base":3}}';
  const query = 'data';
  const expected = { catalog: { nested: { base: 1, rule: 2 } } };
  assert.equal(rego({ modules, data, query }), JSON.stringify([row(query, expected)]));
  const lookup = 'data[pkg]';
  assert.equal(rego({ modules, data, query: lookup }), JSON.stringify([
    row(lookup, expected.catalog, { pkg: 'catalog' }),
    row(lookup, { base: 3, flag: true }, { pkg: 'system' }),
  ]));
});

test('projects computed selectors into a dynamic head and skips conflicts deeper in other branches', () => {
  const modules = [`package catalog
p[k].bad := 1 if k := "x"
p[k].bad := 2 if k := "x"
p[k].ok := 3 if k := "x"
p.x.other := 4`];
  const query = 'data.catalog.p.x[input.key]';
  assert.equal(rego({ modules, query, input: '{"key":"ok"}' }), JSON.stringify([row(query, 3)]));
  assert.equal(rego({ modules, query, input: '{"key":"other"}' }), JSON.stringify([row(query, 4)]));
  assert.throws(() => rego({ modules, query: 'data.catalog.p.x' }), {
    code: 'eval_conflict_error', message: 'object keys must be unique',
  });
});

test('unions contains rules from static and dynamic heads at the same virtual path', () => {
  const modules = ['package catalog\np[k].members contains 1 if k := "x"\np.x.members contains 2'];
  const query = 'data.catalog.p[k].members';
  assert.equal(rego({ modules, query }), JSON.stringify([row(query, [1, 2], { k: 'x' })]));
});
