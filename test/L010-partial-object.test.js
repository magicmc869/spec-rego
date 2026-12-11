import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

// Expected outcomes captured with OPA v1.23.0 and tools/canon.mjs.
const policy = (body) => `package example\n${body}`;
const keyConflict = { code: 'eval_conflict_error', message: 'object keys must be unique' };
const conflictingModules = [
  policy('p[k] := input.first[k]\np[k] := input.other[k]'),
  policy('p[k] := input.second[k]'),
];
const conflictingInput = '{"first":{"dup":1},"second":{"dup":2},"other":{"ok":"kept"}}';

const cases = [
  {
    name: 'missing input leaves an empty object',
    args: {
      modules: [policy('p[k] := input[k]')],
      query: 'data.example.p',
    },
    expected: { r: '[{"expressions":[{"text":"data.example.p","value":{}}]}]' },
  },
  {
    name: 'false body values yield no implicit true entry',
    args: {
      modules: [policy('p[k] if input[k]')],
      input: '{"a":false}',
      query: 'data.example.p',
    },
    expected: { r: '[{"expressions":[{"text":"data.example.p","value":{}}]}]' },
  },
  {
    name: 'nested head uses its ground prefix',
    args: {
      modules: [policy('p.nested[k] if input[k]')],
      input: '{"a":null,"b":false}',
      query: 'data.example.p.nested',
    },
    expected: { r: '[{"expressions":[{"text":"data.example.p.nested","value":{"a":true}}]}]' },
  },
  {
    name: 'undefined head values omit individual rows',
    args: {
      modules: [policy('p[k] := input[k].value if input[k]')],
      input: '{"a":{},"b":{"value":null},"c":{"value":false}}',
      query: 'data.example.p',
    },
    expected: { r: '[{"expressions":[{"text":"data.example.p","value":{"b":null,"c":false}}]}]' },
  },
  {
    name: 'computed head and value share an index',
    args: {
      modules: [policy('p[input.rows[i].key] := input.rows[i].value')],
      input: '{"rows":[{"key":{"x":[1]},"value":null},{"key":[1,2],"value":false}]}',
      query: 'data.example.p',
    },
    expected: { r: '[{"expressions":[{"text":"data.example.p","value":{"[1,2]":false,"{\\"x\\":[1]}":null}}]}]' },
  },
  {
    name: 'ground composite lookup compares by value',
    args: {
      modules: [policy('p[input.key] := input.value')],
      input: '{"key":{"a":[1.0]},"requested":{"a":[1]},"value":false}',
      query: 'data.example.p[input.requested]',
    },
    expected: { r: '[{"expressions":[{"text":"data.example.p[input.requested]","value":false}]}]' },
  },
  {
    name: 'null is a valid requested key',
    args: {
      modules: [policy('p[input.key] := input.value')],
      input: '{"key":null,"value":false}',
      query: 'data.example.p[null]',
    },
    expected: { r: '[{"expressions":[{"text":"data.example.p[null]","value":false}]}]' },
  },
  {
    name: 'equal duplicate entries keep the first spelling',
    args: {
      modules: [policy('p[input.keys[i]] := input.values[i]')],
      input: '{"keys":[1.0,1],"values":[2e0,2.0]}',
      query: 'data.example.p',
    },
    expected: { r: '[{"expressions":[{"text":"data.example.p","value":{"1.0":2e0}}]}]' },
  },
  {
    name: 'one rule can produce a conflict',
    args: {
      modules: [policy('p[input.keys[i]] := i')],
      input: '{"keys":["same","same"]}',
      query: 'data.example.p.same',
      strict: true,
    },
    expected: { e: keyConflict },
  },
  {
    name: 'whole object detects cross-module conflict',
    args: {
      modules: conflictingModules,
      input: conflictingInput,
      query: 'data.example.p',
    },
    expected: { e: keyConflict },
  },
  {
    name: 'free key detects cross-module conflict',
    args: {
      modules: conflictingModules,
      input: conflictingInput,
      query: 'data.example.p[k]',
    },
    expected: { e: keyConflict },
  },
  {
    name: 'ground lookups isolate conflicts by key',
    args: {
      modules: conflictingModules,
      input: conflictingInput,
      query: 'data.example.p.ok',
    },
    expected: { r: '[{"expressions":[{"text":"data.example.p.ok","value":"kept"}]}]' },
  },
  {
    name: 'unrelated conflict leaves missing ground key undefined',
    args: {
      modules: conflictingModules,
      input: conflictingInput,
      query: 'data.example.p.absent',
    },
    expected: { r: '[]' },
  },
  {
    name: 'successful lookup does not hide whole-object conflict',
    args: {
      modules: conflictingModules,
      input: conflictingInput,
      query: 'data.example.p.ok; data.example.p',
    },
    expected: { e: keyConflict },
  },
  {
    name: 'package reads include a nested partial object',
    args: {
      modules: [policy('p.nested[k] := input[k]')],
      input: '{"a":null,"b":false}',
      query: 'data.example',
    },
    expected: { r: '[{"expressions":[{"text":"data.example","value":{"p":{"nested":{"a":null,"b":false}}}}]}]' },
  },
  {
    name: 'package reads detect a partial-object conflict',
    args: {
      modules: conflictingModules,
      input: conflictingInput,
      query: 'data.example',
    },
    expected: { e: keyConflict },
  },
  {
    name: 'unrelated rule lookup skips a conflicting partial object',
    args: {
      modules: [...conflictingModules, policy('q := 42')],
      input: conflictingInput,
      query: 'data.example.q',
    },
    expected: { r: '[{"expressions":[{"text":"data.example.q","value":42}]}]' },
  },
  {
    name: 'ground variable head binds the requested number before the body',
    args: {
      modules: [policy('p[k] := k if input[k]')],
      input: '[true,true]',
      query: 'data.example.p[1.0]; data.example.p[1]',
    },
    expected: { r: '[{"expressions":[{"text":"data.example.p[1.0]","value":1.0},{"text":"data.example.p[1]","value":1.0}]}]' },
  },
  {
    name: 'exponent index is undefined for a bound array index',
    args: {
      modules: [policy('p[k] := k if input[k]')],
      input: '[true,true]',
      query: 'data.example.p[1e0]',
    },
    expected: { r: '[]' },
  },
  {
    name: 'a missing lookup can succeed with a different number spelling',
    args: {
      modules: [policy('p[k] := k if input.values[k]')],
      input: '{"values":[true,true],"keys":[1e0,1]}',
      query: 'data.example.p[input.keys[i]]; i',
    },
    expected: { r: '[{"bindings":{"i":1},"expressions":[{"text":"data.example.p[input.keys[i]]","value":1},{"text":"i","value":1}]}]' },
  },
  {
    name: 'full cache uses object key equality on lookup',
    args: {
      modules: [policy('p[k] := k if input[k]')],
      input: '[true,true]',
      query: 'data.example.p; data.example.p[1e0]',
    },
    expected: { r: '[{"expressions":[{"text":"data.example.p","value":{"0":0,"1":1}},{"text":"data.example.p[1e0]","value":1}]}]' },
  },
  {
    name: 'scoped cache does not seed the whole object',
    args: {
      modules: [policy('p[k] := k if input[k]')],
      input: '[true,true]',
      query: 'data.example.p[1.0]; data.example.p',
    },
    expected: { r: '[{"expressions":[{"text":"data.example.p[1.0]","value":1.0},{"text":"data.example.p","value":{"0":0,"1":1}}]}]' },
  },
  {
    name: 'ground variable head uses base document key spelling',
    args: {
      modules: [policy('p[k] := k if data.source[k]')],
      query: 'data.example.p[1.0]; data.example.p[1]',
      data: '{"source":{"1.0":true}}',
    },
    expected: { r: '[{"expressions":[{"text":"data.example.p[1.0]","value":1.0},{"text":"data.example.p[1]","value":1.0}]}]' },
  },
  {
    name: 'partial objects compose through a ground lookup',
    args: {
      modules: [policy('p[k] := q[k]\nq[k] := input.a[k]\nq[k] := input.b[k]')],
      input: '{"a":{"dup":1,"ok":[null]},"b":{"dup":2}}',
      query: 'data.example.p.ok[0]',
    },
    expected: { r: '[{"expressions":[{"text":"data.example.p.ok[0]","value":null}]}]' },
  },
];

for (const { name, args, expected } of cases) {
  test(name, () => {
    if (expected.e === undefined) assert.equal(rego(args), expected.r);
    else assert.throws(() => rego(args), { name: 'RegoError', ...expected.e });
  });
}
