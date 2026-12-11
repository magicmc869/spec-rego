import assert from 'node:assert/strict';
import test from 'node:test';
import { compileProgram } from '../src/core/compile.js';
import { Context } from '../src/core/env.js';
import { ruleOf } from '../src/core/registry.js';
import { treeNodeAt } from '../src/compiler/modules.js';
import { rego } from '../src/index.js';
import { parseModule, parseQuery } from '../src/parser/parser.js';

const policy = (...rules) => ['package fallback', ...rules, ''].join('\n');
const response = 'data.fallback.response';

// Expected results verified against OPA v1.23.0.
test('an undefined head with a successful body uses the default collection', () => {
  const modules = [policy('default response := {"items": [1.0, null], "tags": {"b", "a"}}',
    'response := input.absent if input.ready')];
  const query = `${response}.items[0]; ${response}.tags`;
  const actual = rego({ modules, input: '{"ready":true}', query });
  assert.equal(actual, '[{"expressions":[{"text":"data.fallback.response.items[0]","value":1.0},' +
    '{"text":"data.fallback.response.tags","value":["a","b"]}]}]');
});

test('a false default is defined and fails a body literal', () => {
  const modules = [policy('default response := false', 'response := input.absent')];
  assert.equal(rego({ modules, query: response }),
    '[{"expressions":[{"text":"data.fallback.response","value":false}]}]');
  assert.equal(rego({ modules, query: `${response}; true` }), '[]');
});

test('a successful rule can return null in preference to the default', () => {
  const modules = [policy('default response := 1', 'response := null if input.ready')];
  assert.equal(rego({ modules, input: '{"ready":true}', query: response }),
    '[{"expressions":[{"text":"data.fallback.response","value":null}]}]');
});

test('the default can fill a nested rule with a numeric ground segment', () => {
  const modules = [policy('default nested[1].value := {"k": null}', 'nested[1].value := input.absent')];
  assert.equal(rego({ modules, query: 'data.fallback.nested[1].value.k' }),
    '[{"expressions":[{"text":"data.fallback.nested[1].value.k","value":null}]}]');
});

test('a conflict between regular rules retains both source locations', () => {
  const modules = [policy('default response := 1', 'response := 1'), policy('response := 2')];
  assert.throws(() => rego({ modules, query: response }), {
    code: 'eval_conflict_error',
    message: 'rule data.fallback.response produced conflicting values:\n  1 at module-0.rego:3\n  2 at module-1.rego:2',
  });
});

test('a reference nested in a default collection raises a parse error even when unused', () => {
  const modules = [policy('default response := {"items": [data.other]}')];
  assert.throws(() => rego({ modules, query: 'true' }), { code: 'rego_parse_error' });
});

test('the registry evaluates constant and implicit-true function defaults', () => {
  const source = policy('default resolve(x, _) := null', 'resolve(0, _) := false', 'default predicate(x)');
  const program = compileProgram([parseModule(source, 0)], parseQuery('true'));
  const ctx = new Context({ program });
  const fallback = ruleOf('default');
  // L011 dispatches to this entry after trying the regular function definitions.
  assert.equal(fallback.value(treeNodeAt(program.tree, ['fallback', 'resolve']).rules, ctx), null);
  assert.equal(fallback.value(treeNodeAt(program.tree, ['fallback', 'predicate']).rules, ctx), true);
});

test('a function takes its default only for input tuples with no result', () => {
  const modules = [policy('default resolve(x) := null', 'resolve(0) := false')];
  const query = 'data.fallback.resolve(input.items[i], out)';
  assert.deepEqual(JSON.parse(rego({ modules, input: '{"items":[0,1]}', query })), [
    { bindings: { i: 0, out: false }, expressions: [{ text: query, value: true }] },
    { bindings: { i: 1, out: null }, expressions: [{ text: query, value: true }] },
  ]);
  assert.equal(rego({ modules, query: 'data.fallback.resolve(input.absent)' }), '[]');
});

test('a function default can match a bound output argument', () => {
  const modules = [policy('default resolve(x) := 3', 'resolve(0) := 2')];
  const query = 'data.fallback.resolve(0, 3)';
  assert.deepEqual(JSON.parse(rego({ modules, query })), [
    { expressions: [{ text: query, value: true }] },
  ]);
  assert.equal(rego({ modules, query: 'data.fallback.resolve(0, 4)' }), '[]');
});

test('a function with only a default returns implicit true through a local call', () => {
  const modules = [policy('default predicate(_)', 'response := predicate(1)')];
  assert.deepEqual(JSON.parse(rego({ modules, query: response })), [
    { expressions: [{ text: response, value: true }] },
  ]);
});
