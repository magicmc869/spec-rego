import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

const policy = (...statements) => ['package checks', ...statements, ''].join('\n');
const query = 'data.checks.answer';

// Expected outcomes verified with OPA v1.23.0.
export const cases = [
  {
    name: 'aliases are per file even within one package',
    modules: [
      policy('import input.first as label', 'one := label', 'answer := [one, two]'),
      policy('import input.second as label', 'two := label'),
    ],
    input: '{"first":"a","second":"b"}',
    value: ['a', 'b'],
  },
  {
    name: 'an alias takes precedence over a rule name in the same package',
    modules: [policy('import input.value as label', 'label := false', 'answer := label')],
    input: '{"value":true}',
    value: true,
  },
  {
    name: 'an assignment pattern shadows the import in its rule',
    modules: [policy('import input.value as label', 'answer := label if { [label] := [42] }')],
    input: '{"value":true}',
    value: 42,
  },
  {
    name: 'a ref suffix can use a second imported alias as an index',
    modules: [policy('import data.records', 'import input.selected as id', 'answer := records[id].status')],
    data: '{"records":{"a":{"status":false},"b":{"status":true}}}',
    input: '{"selected":"a"}',
    value: false,
  },
  {
    name: 'an implicit alias can replace the input root',
    modules: [policy('import input.payload.input', 'answer := input.value')],
    input: '{"value":1,"payload":{"input":{"value":2}}}',
    value: 2,
  },
  {
    name: 'an inserted data ref does not resolve its root through another alias',
    modules: [policy('import input.payload.data', 'import data.records', 'answer := [data, records]')],
    data: '{"records":true}',
    input: '{"payload":{"data":false}}',
    value: [false, true],
  },
  {
    name: 'an implicit data alias expands only once',
    modules: [policy('import data.payload.data', 'import data.records', 'answer := [data.value, records]')],
    data: '{"payload":{"data":{"value":false}},"records":true}',
    value: [false, true],
  },
  {
    name: 'wildcard aliases are fresh for each import',
    modules: [policy('import data.a as _', 'import input.b as _', 'answer := 42')],
    value: 42,
  },
  {
    name: 'an import ending in a keyword needs an alias',
    modules: [policy('import data.docs["if"]', 'answer := 42')],
    error: { code: 'rego_parse_error' },
  },
  {
    name: 'duplicate errors name the first import using OPA reference syntax',
    modules: [policy('import data["if"].doc as item', 'import input.item', 'import data.other as item', 'answer := 42')],
    error: { code: 'rego_compile_error', message: 'import must not shadow import data["if"].doc as item' },
    errors: 2,
  },
  {
    name: 'a duplicate error preserves Unicode in an import path',
    modules: [policy('import data.docs["\\u00a0\\u200d\\u2028\\ue000"] as item', 'import input.item')],
    error: {
      code: 'rego_compile_error',
      message: 'import must not shadow import data.docs["\u00a0\u200d\u2028\ue000"] as item',
    },
  },
  {
    name: 'a duplicate error uses Go quoting for a key containing a control character',
    modules: [policy('import data.docs["\\u00a0\\u0000"] as item', 'import input.item')],
    error: {
      code: 'rego_compile_error',
      message: 'import must not shadow import data.docs["\\u00a0\\x00"] as item',
    },
  },
  {
    name: 'a duplicate error shows a quote verbatim when the key has no controls or backslashes',
    modules: [policy('import data.docs["a\\"b"] as item', 'import input.item')],
    error: {
      code: 'rego_compile_error',
      message: 'import must not shadow import data.docs["a"b"] as item',
    },
  },
  {
    name: 'a potential recursion error displays the expanded import reference',
    modules: [policy('import data.checks as lookup', 'answer := lookup[ key ]')],
    error: {
      code: 'rego_recursion_error',
      message: 'rule data.checks.answer may be recursive: data.checks.answer -> data.checks.answer ' +
        '(data.checks[key] refers to data.checks.answer if key is "answer")',
    },
  },
  {
    name: 'a future import participates in duplicate alias checks',
    modules: [policy('import future.keywords', 'import input.keywords', 'answer := 42')],
    error: { code: 'rego_compile_error', message: 'import must not shadow import future.keywords' },
  },
  {
    name: 'rego version imports do not introduce document aliases',
    modules: [policy('import rego.v1', 'v1 := 42', 'answer := v1')],
    value: 42,
  },
  {
    name: 'explicit aliases cannot use a document root name',
    modules: [policy('import data.docs as input', 'answer := 42')],
    error: { code: 'rego_parse_error', message: 'unexpected import alias, must not be a reserved name, got: input' },
  },
  {
    name: 'a future keyword import can have an additional string segment',
    modules: [policy('import future.keywords.if.extra', 'answer := 42')],
    value: 42,
  },
  {
    name: 'an enabled logic keyword cannot be used as a later explicit alias',
    modules: [policy('import future.keywords.and', 'import input.value as and', 'answer := 42')],
    error: { code: 'rego_parse_error', message: 'unexpected and keyword: expected var' },
  },
];

for (const { name, value, error, errors, ...request } of cases) {
  test(name, () => {
    if (error) {
      assert.throws(() => rego({ ...request, query }), (err) => {
        assert.equal(err.name, 'RegoError');
        assert.equal(err.code, error.code);
        if (error.message) assert.equal(err.message, error.message);
        if (errors) assert.deepEqual(err.errors, Array.from({ length: errors }, () => error));
        return true;
      });
    } else {
      assert.equal(rego({ ...request, query }), JSON.stringify([{ expressions: [{ text: query, value }] }]));
    }
  });
}
