// L024-some-in: existential iteration with key and value patterns.

import { evaluate } from '../core/eval.js';
import { num } from '../core/number.js';
import { defineNode, defineStage, defineSyntax } from '../core/registry.js';
import { INFIX } from '../core/syntax.js';
import { arrayOf, isArray, isObject, isSet, keyOf, objectOf, setOf } from '../core/value.js';
import { evalArgs } from '../eval/eval/builtins.js';
import { valueStep } from '../eval/eval/lookup.js';
import { unifyTerms } from './unify.js';

const OPERAND_POWER = INFIX.in.power + 1;
const ITERATION = 'SomeInIteration';
const DOMAIN_SET = 'SomeInDomainSet';

function literalValue(term) {
  if (term.kind === 'Scalar') return term.value;
  if (term.kind === 'ObjectTerm') {
    const pairs = term.entries.map(([key, value]) => [literalValue(key), literalValue(value)]);
    return pairs.some((pair) => pair.includes(undefined)) ? undefined : objectOf(pairs);
  }
  if (term.kind !== 'ArrayTerm' && term.kind !== 'SetTerm') return undefined;
  const values = term.items.map(literalValue);
  if (values.includes(undefined)) return undefined;
  return term.kind === 'ArrayTerm' ? arrayOf(values) : setOf(values);
}

function normalizePattern(term) {
  if (term.kind === 'ArrayTerm') term.items.forEach(normalizePattern);
  if (term.kind !== 'ObjectTerm') return term;
  const entries = new Map();
  for (const [key, value] of term.entries) {
    const literal = literalValue(key);
    // Repeated literal keys use the last pattern, as in a Rego object term.
    entries.set(literal === undefined ? key : keyOf(literal), [key, normalizePattern(value)]);
  }
  term.entries = [...entries.values()];
  return term;
}

function parseSomeIn(p, start) {
  const first = normalizePattern(p.parseTerm(OPERAND_POWER));
  const key = p.accept(',') ? first : null;
  const value = key === null ? first : normalizePattern(p.parseTerm(OPERAND_POWER));
  p.expect('in');
  const domain = p.parseTerm(OPERAND_POWER);
  return { kind: 'SomeIn', text: p.text(start), key, value, domain, negated: false, with: [] };
}

function* entries(domain) {
  if (isArray(domain)) {
    for (const [index, value] of domain.entries()) yield [num(index), value];
  } else if (isObject(domain)) {
    yield* domain.entries();
  } else if (isSet(domain)) {
    for (const value of domain.values()) yield [value, value];
  }
}

function bindsKey(term, env) {
  if (term.kind === 'Var') return !env.isBound(term.name);
  if (term.kind === 'ArrayTerm') return term.items.some((item) => bindsKey(item, env));
  if (term.kind === 'ObjectTerm') return term.entries.some(([, item]) => bindsKey(item, env));
  return false;
}

function matchPattern(pattern, value, env) {
  return unifyTerms(pattern, { kind: 'Scalar', value }, env);
}

function* selectValues(key, domain, env) {
  if (key !== null && !bindsKey(key, env)) {
    for (const [index, bound] of evaluate(key, env)) {
      // Looking up a set returns the lookup key itself, including its number spelling.
      const value = valueStep(domain, index);
      if (value !== undefined) yield [value, bound];
    }
    return;
  }
  for (const [index, value] of entries(domain)) {
    for (const bound of key === null ? [env] : matchPattern(key, index, env)) yield [value, bound];
  }
}

function* evalSomeIn({ key, value, domain }, env) {
  for (const [collection, bound] of evaluate(domain, env)) {
    for (const [item, scoped] of selectValues(key, collection, bound)) yield* matchPattern(value, item, scoped);
  }
}

function* evalSet(term, env) {
  for (const [values, bound] of evalArgs(term.items, env)) yield [setOf(values), bound];
}

// The module compiler recognizes SomeIn for name resolution and safety. Once
// compiled, route its evaluation through this leaf's registered node.
function lower(node, inIteration = false) {
  if (Array.isArray(node)) {
    for (const child of node) lower(child, inIteration);
    return;
  }
  if (node === null || typeof node !== 'object' || node.kind === 'Scalar') return;
  const inside = inIteration || node.kind === 'SomeIn';
  if (node.kind === 'SomeIn') node.kind = ITERATION;
  if (inside && node.kind === 'SetTerm') node.kind = DOMAIN_SET;
  for (const child of Object.values(node)) lower(child, inside);
}

function lowerProgram({ modules, query }) {
  lower(modules);
  lower(query);
}

defineNode('SomeIn', evalSomeIn);
defineNode(ITERATION, evalSomeIn);
defineNode(DOMAIN_SET, evalSet);
defineSyntax('literal', 'some in', parseSomeIn);
defineStage('lower-some-in', lowerProgram);
