import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

// Expected outcomes were captured with the OPA v1.23.0 CLI.

const successes = [
  ['mixed delimiters and nested quoted braces',
    { query: '$`raw {$"nested={"}"}"} {"a{b"}`' }, 'raw nested=} a{b'],
  ['comment inside a quoted template hole',
    { query: '$"value={ # ignore } $\n false\n}"' }, 'value=false'],
  ['raw escape consumes only the backslash before a brace',
    { query: '$`x\\\\{y {1}\r\nz`' }, 'x\\{y 1\r\nz'],
  ['JSON escapes and handled surrogate pairs',
    { query: '$"\\uD83D\\uDE00\\{\\uD800={null}"' }, '😀{�=null'],
  ['undefined collection member makes the whole hole missing',
    { query: '$"x={[input.missing]} y={false} z={null}"', input: '{}' }, 'x=<undefined> y=false z=null'],
  ['comparison in a hole retains false',
    { query: '$"{1 == 2}, {null < false}"' }, 'false, true'],
  ['scalar interpolation with a modifier stays constant',
    { query: '$"{false with input as z}"' }, 'false'],
  ['local assignments and rule references',
    { query: 'data.example.message', modules: ['package example\nlabel := input.label\nmessage := $"<{prefix}:{label}>" if { prefix := "tag" }'], input: '{"label":"hi"}' }, '<tag:hi>'],
  ['wrong-type input leaves builtin undefined in a hole',
    { query: '$"{internal.template_string(input)}"', input: '1' }, '<undefined>'],
  ['successive document modifiers inside a hole',
    { query: '$"{input with input.a as 1 with input.b as 2}"' }, '{"a": 1, "b": 2}'],
  ['keyed comprehension over an object',
    { query: '$"{[v | some k, v in {"b": 2, "a": 1}]}"' }, '[1, 2]'],
  ['comprehension-local variable shadows a rule',
    { query: 'data.ex.p', modules: ['package ex\nx := 42\np := $"{[x | some x in [1]]}"'] }, '[1]'],
  ['function template pattern can use a body variable',
    { query: 'data.ex.p', modules: ['package ex\np := f("foo")\nf($"{x}") := 42 if { x = "foo" }'] }, 42],
];

const errors = [
  ['template in a rule conflict',
    { query: 'data.example.message', modules: ['package example\nmessage := $"{input.x}"\nmessage := $"fixed"'], input: '{"x":"vary"}' }, 'eval_conflict_error',
    'rule data.example.message produced conflicting values:\n  "vary" at module-0.rego:2\n  "fixed" at module-0.rego:3'],
  ['never bind an index from a hole',
    { query: 'false; $"{input.items[i]}"' }, 'rego_compile_error',
    'var i is undeclared'],
  ['a template use precedes a later assignment',
    { query: '$"{input.items[i]}"; i := 0' }, 'rego_compile_error',
    'var i referenced above'],
  ['wildcard does not refer to one outside the hole',
    { query: 'input[_]; $"{input[_]}"', input: '[true]' }, 'rego_compile_error',
    'var _ is undeclared'],
  ['a bare wildcard uses its source spelling in errors',
    { query: '$"{_}"' }, 'rego_unsafe_var_error', 'var _ is unsafe'],
  ['nested template does not change unsafe variable errors',
    { query: '$"outer={$"inner={name}"}"' }, 'rego_unsafe_var_error',
    'var name is unsafe'],
  ['reject relation calls',
    { query: '$"{walk(input)}"' }, 'rego_compile_error',
    'illegal call to relation built-in \'walk\' that may cause multiple outputs'],
  ['reject undefined function in a hole',
    { query: '$"{missing.fn(input)}"' }, 'rego_type_error',
    'undefined function missing.fn'],
  ['value calls in holes reject an output operand',
    { query: '$"{count([1], 1)}"' }, 'rego_type_error',
    'count: arity mismatch'],
  ['multiple outputs conflict in non-strict evaluation',
    { query: 'internal.template_string([{1, 2}])' }, 'eval_conflict_error',
    'template-strings must not produce multiple outputs'],
  ['direct rendering rejects raw composites at runtime',
    { query: 'internal.template_string([[1]])' }, 'eval_internal_error',
    'illegal argument type: array'],
  ['direct rendering statically rejects a known non-array operand',
    { query: 'internal.template_string(false)' }, 'rego_type_error',
    'internal.template_string: invalid argument(s)'],
  ['strict wrong-type input reports exact builtin diagnostic',
    { query: '$"{internal.template_string(input)}"', input: '1', strict: true }, 'eval_type_error',
    'internal.template_string: operand 1 must be array but got number'],
  ['reject an empty hole',
    { query: '$"{ }"' }, 'rego_parse_error'],
  ['reject a document-dependent template in a default rule',
    { query: 'data.ex.p', modules: ['package ex\ndefault p := $"{input.x}"'] }, 'rego_parse_error'],
  ['reject several expressions in a hole',
    { query: '$"{1; 2}"' }, 'rego_parse_error'],
  ['reject assignment in a hole',
    { query: '$"{x := 1}"' }, 'rego_parse_error'],
  ['reject explicit unification in a hole',
    { query: '$"{eq(1, 1)}"' }, 'rego_parse_error'],
  ['reject negation in a hole',
    { query: '$"{not true}"' }, 'rego_parse_error'],
  ['reject some in a hole',
    { query: '$"{some x}"' }, 'rego_parse_error'],
  ['reject every in a hole',
    { query: '$"{every x in [] { true }}"' }, 'rego_parse_error'],
  ['reject a quoted line break outside a hole',
    { query: '$"one\ntwo"' }, 'rego_parse_error'],
  ['reject a quoted CRLF outside a hole',
    { query: '$"one\r\ntwo"' }, 'rego_parse_error'],
  ['reject a literal control character in a quoted part with JSON escapes',
    { query: '$"one\t\\ntwo"' }, 'rego_parse_error'],
  ['reject an unbound replacement variable in a hole',
    { query: '$"{input with input as [x]}"' }, 'rego_unsafe_var_error', 'var x is unsafe'],
  ['reject a malformed Unicode escape',
    { query: '$"\\u00xy"' }, 'rego_parse_error'],
  ['reject indexing an adjacent template literal',
    { query: '$"x"[0]' }, 'rego_parse_error'],
  ['reject indexing a parenthesized template literal',
    { query: '($"x")[0]' }, 'rego_parse_error'],
];

for (const [description, options, expected] of successes) {
  test(description, () => {
    const rows = [{ expressions: [{ text: options.query, value: expected }] }];
    assert.deepEqual(JSON.parse(rego(options)), rows);
  });
}

for (const [description, options, code, message] of errors) {
  test(description, () => {
    assert.throws(() => rego(options), message === undefined ? { code } : { code, message });
  });
}

test('iteration around a template', () => {
  const iteration = 'input.keys[i]';
  const template = '$"{i}={input.values[i]}"';
  const input = '{"keys":[true,true,true],"values":[false,null]}';
  const expected = ['0=false', '1=null', '2=<undefined>'].map((value, i) => ({
    bindings: { i },
    expressions: [{ text: iteration, value: true }, { text: template, value }],
  }));
  assert.deepEqual(JSON.parse(rego({ query: `${iteration}; ${template}`, input })), expected);
});

test('operand bags and primitive pieces', () => {
  const query = 'internal.template_string(["x", set(), {[false]}, 0, {"!"}], out)';
  assert.deepEqual(JSON.parse(rego({ query })), [{
    bindings: { out: 'x<undefined>[false]0!' },
    expressions: [{ text: query, value: true }],
  }]);
});

test('a local variable interpolation is unaffected by its modifier', () => {
  const assignment = 'x := 1';
  const template = '$"{x with input as z}"';
  assert.deepEqual(JSON.parse(rego({ query: `${assignment}; ${template}` })), [{
    bindings: { x: 1 },
    expressions: [{ text: assignment, value: true }, { text: template, value: '1' }],
  }]);
});
