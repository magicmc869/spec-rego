import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';
import { compileProgram } from '../src/core/compile.js';
import { parseModule } from '../src/parser/parser.js';

const policy = (...lines) => [...lines, ''].join('\n');

test('attaches package, document, and rule annotations to their declarations', () => {
  const source = policy(
    '# METADATA',
    '# title: Package',
    'package example',
    'import data.other as lib',
    '# METADATA',
    '# entrypoint: true',
    '# custom:',
    '#   shared: &settings {count: 9007199254740993}',
    '#   copy: *settings',
    '# METADATA',
    '# description: >-',
    '#   Read the',
    '#   settings.',
    'p := 1',
  );
  const mod = parseModule(source);
  const program = compileProgram([mod], []);
  assert.deepEqual(program.annotations.map(({ scope, path }) => [scope, path]), [
    ['package', ['example']],
    ['document', ['example', 'p']],
    ['rule', ['example', 'p']],
  ]);
  assert.equal(mod.package.annotations[0].title, 'Package');
  const [document, rule] = mod.rules[0].annotations;
  assert.equal(document.entrypoint, true);
  assert.equal(document.custom.shared.count.text, '9007199254740993');
  assert.deepEqual(document.custom.copy, document.custom.shared);
  assert.equal(rule.description, 'Read the settings.');
});

test('reports malformed YAML before attempting to attach the block', () => {
  const module = policy(
    'package example',
    '# METADATA',
    '# title: |',
    '#   first',
    '#  second',
    'p := 1',
  );
  assert.throws(() => rego({ modules: [module], query: 'data.example.p' }), {
    code: 'rego_parse_error',
    message: 'yaml: line 2: did not find expected key',
  });
});

test('reports a metadata parse error before checking an unsafe rule', () => {
  const module = policy('package example', '# METADATA', '# title: [broken', 'p := x');
  assert.throws(() => rego({ modules: [module], query: 'data.example.p' }), {
    code: 'rego_parse_error',
    message: "yaml: line 1: did not find expected ',' or ']'",
  });
});

test('distinguishes invalid placement from duplicate document scope', () => {
  const beforeImport = policy(
    'package example', '# METADATA', '# scope: rule', 'import data.other', 'p := 1',
  );
  assert.throws(() => rego({ modules: [beforeImport], query: 'data.example.p' }), {
    code: 'rego_parse_error',
    message: "annotation scope 'rule' must be applied to rule (have import)",
  });

  const first = policy('package example', '# METADATA', '# scope: document', 'p := 1');
  const second = policy('package example', '# METADATA', '# scope: document', 'p := 1 if false');
  assert.throws(() => rego({ modules: [first, second], query: 'data.example.p' }), {
    code: 'rego_type_error',
    message: 'document annotation redeclared: module-0.rego:2',
  });
});
