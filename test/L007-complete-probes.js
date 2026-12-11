import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

const policy = (...rules) => ['package probes', ...rules, ''].join('\n');
const query = 'data.probes.p';
const zero = '{"zero":0}';
const divideByZero = { code: 'eval_builtin_error', message: 'div: divide by zero' };

function conflict(path, ...valuesAndLines) {
  return {
    code: 'eval_conflict_error',
    message: [`rule ${path} produced conflicting values:`, ...valuesAndLines.map(([value, line]) =>
      `  ${value} at module-0.rego:${line}`)].join('\n'),
  };
}

test('conflict paths preserve verbatim keys and quote keys with controls', () => {
  for (const [key, printed] of [
    ['\u2028', '"\u2028"'],
    ['a"b', '"a"b"'],
    ['\\\u200d', '"\\\\\\u200d"'],
  ]) {
    const head = `p[${JSON.stringify(key)}].v`;
    const modules = [policy(`${head} := false`, `${head} := null`)];
    assert.throws(() => rego({ modules, query: `data.probes.${head}` }),
      conflict(`data.probes.p[${printed}].v`, ['false', 2], ['null', 3]));
  }
});

test('numeric aliases contribute all namespace children to reference typing', () => {
  const modules = [policy('p[1].foo := 1', 'p[1.0].bar := 2')];
  for (const ref of [`${query}[1].bar.x`, `${query}[1.0].foo.x`]) {
    assert.throws(() => rego({ modules, query: ref }), {
      code: 'rego_type_error', message: `undefined ref: ${ref}`,
    });
  }
  assert.equal(rego({ modules, query: `${query}[1].bar` }), '[]');
});

test('type checking applies to aliased numeric references in a complete head', () => {
  const modules = [policy('p[1].foo := 1', 'q := p[1.0].foo["😀"]')];
  assert.throws(() => rego({ modules, query: 'data.probes.q' }), {
    code: 'rego_type_error',
    message: 'undefined ref: data.probes.p[1.0].foo["😀"]',
  });
});

test('only matching ground input guards participate in choosing agreeing heads', () => {
  const result = '[{"expressions":[{"text":"data.probes.p","value":2}]}]';
  for (const guard of ['input.flag', 'input.flag == "yes"', '"yes" = input.flag', '{ k := "flag"; input[k] }']) {
    const modules = [policy(`p := 1 if ${guard}`, 'p := 2', 'p := 2 if 1 / input.zero')];
    assert.equal(rego({ modules, query, input: zero, strict: true }), result);
  }
  const modules = [policy('p := 1 if input.flag', 'p := 2', 'p := 2 if 1 / input.zero')];
  const input = '{"zero":0,"flag":false}';
  assert.equal(rego({ modules, query, input }), result);
  assert.throws(() => rego({ modules, query, input, strict: true }), divideByZero);
});

test('a builtin failure before a conflict takes precedence in strict mode', () => {
  const modules = [policy('p := 2', 'p := 1 / input.zero', 'p := 3')];
  assert.throws(() => rego({ modules, query, input: zero }), conflict(query, ['2', 2], ['3', 4]));
  assert.throws(() => rego({ modules, query, input: zero, strict: true }), divideByZero);
});

test('strict arithmetic reports the exact type of a dynamic operand', () => {
  const modules = [policy('p := input.x / 2', 'p := 7')];
  const input = '{"x":"1"}';
  assert.equal(rego({ modules, query, input }), '[{"expressions":[{"text":"data.probes.p","value":7}]}]');
  assert.throws(() => rego({ modules, query, input, strict: true }), {
    code: 'eval_type_error', message: 'div: operand 1 must be number but got string',
  });
});

test('strict remainder distinguishes fractional operands from zero divisors', () => {
  const modules = [policy('p := input.x % input.y', 'p := 7')];
  for (const [input, message] of [
    ['{"x":1.5,"y":2}', 'rem: modulo on floating-point number'],
    ['{"x":3,"y":0}', 'rem: modulo by zero'],
  ]) {
    assert.throws(() => rego({ modules, query, input, strict: true }), {
      code: 'eval_builtin_error', message,
    });
  }
});

test('diagnostic collection resumes with later argument tuples and definitions', () => {
  const input = '{"answers":[8,2,3],"denoms":[0,1,1]}';
  for (const definition of [
    'p := input.answers[i] if 1 / input.denoms[i]',
    'p := input.answers[i] / input.denoms[i] if input.denoms[i]',
  ]) {
    const modules = [policy('p := 1', 'p := 2', definition, 'p := 4')];
    for (const strict of [false, true]) {
      assert.throws(() => rego({ modules, query, input, strict }),
        conflict(query, ['1', 2], ['2', 3], ['2', 4], ['4', 5]));
    }
  }
});

test('diagnostic-only builtin errors stay suppressed through a rule dependency', () => {
  const modules = [policy('p := q', 'q := 2', 'q := 3', 'q := 1 / input.zero', 'q := 4')];
  assert.throws(() => rego({ modules, query, input: zero, strict: true }),
    conflict('data.probes.q', ['2', 3], ['3', 4], ['4', 6]));
});
