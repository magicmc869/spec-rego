import { evaluate, match } from '../core/eval.js';
import { defineMatch, defineSpecial, extendNode } from '../core/registry.js';
import { compare, equal, isObject, keyOf } from '../core/value.js';
import { evalArgs } from '../eval/eval/builtins.js';
import { prepareOperands } from './unify/operands.js';

// A private operand for values already evaluated or obtained from a document.
const known = (value) => ({ kind: 'Value', value });
const empty = [];
const setTerms = new Set(['SetTerm', 'RuntimeSetTerm']);

function resolve(term, env) {
  if (term.kind === 'Var') {
    const value = env.lookup(term.name);
    if (value !== undefined) return known(value);
  }
  return term.kind === 'Scalar' ? known(term.value) : term;
}

// Only arrays and objects can act as structural patterns. Other terms use
// the evaluator, which also owns ref enumeration and call error handling.
function needsBindings(term, env) {
  switch (term.kind) {
    case 'Var': return env.lookup(term.name) === undefined;
    case 'ArrayTerm':
    case 'RuntimeSetTerm':
    case 'SetTerm': return term.items.some((item) => needsBindings(item, env));
    case 'ObjectTerm': return term.entries.some((pair) => pair.some((item) => needsBindings(item, env)));
    default: return false;
  }
}

function arrayItems(term) {
  if (term.kind === 'ArrayTerm') return term.items;
  if (term.kind === 'Value' && Array.isArray(term.value)) return term.value.map(known);
  return null;
}

function objectSize(term) {
  if (term.kind === 'ObjectTerm') return term.entries.length;
  if (term.kind === 'Value' && isObject(term.value)) return term.value.size;
  return null;
}

function* objectEntries(term, env) {
  if (term.kind === 'Value') {
    yield [new Map(term.value.entries().map(([key, value]) => [keyOf(key), known(value)])), env];
    return;
  }
  for (const [keys, bound] of evalArgs(term.entries.map(([key]) => key), env)) {
    const entries = keys.map((key, index) => [key, term.entries[index][1]]);
    entries.sort(([a], [b]) => compare(a, b));
    yield [new Map(entries.map(([key, value]) => [keyOf(key), value])), bound];
  }
}

function* pairObjects(a, b, env) {
  for (const [left, bound] of objectEntries(a, env)) {
    for (const [right, next] of objectEntries(b, bound)) {
      if (left.size !== right.size || [...left.keys()].some((key) => !right.has(key))) continue;
      yield [next, [...left].map(([key, value]) => [value, right.get(key)])];
    }
  }
}

function* compareValues(a, b, env) {
  for (const bound of match(a, b, env)) yield [bound, empty];
}

function* evaluateOperand(term, other, env, left) {
  for (const [value, bound] of evaluate(term, env)) {
    const operand = known(value);
    yield [bound, [left ? [operand, other] : [other, operand]]];
  }
}

function isDynamic(term) {
  return !setTerms.has(term.kind) && !['Value', 'Var', 'ArrayTerm', 'ObjectTerm'].includes(term.kind);
}

function needsKeys(term, env) {
  return term.kind === 'ObjectTerm' && term.entries.some(([key]) => needsBindings(key, env));
}

function pairCollections(a, b, env) {
  const left = arrayItems(a);
  const right = arrayItems(b);
  if (left !== null || right !== null) {
    if (left === null || right === null || left.length !== right.length) return empty;
    return [[env, left.map((item, index) => [item, right[index]])]];
  }

  const size = objectSize(a);
  if (size === null || size !== objectSize(b)) return empty;
  if (needsKeys(a, env) || needsKeys(b, env)) return null;
  return pairObjects(a, b, env);
}

// A null step means the pair is waiting for another pair to ground a
// variable. An empty iterable means the pair cannot unify on this branch.
function step(a, b, env) {
  if (a.kind === 'Value' && b.kind === 'Value') {
    return equal(a.value, b.value) ? [[env, empty]] : empty;
  }
  if (isDynamic(a)) return evaluateOperand(a, b, env, true);
  if (isDynamic(b)) return evaluateOperand(b, a, env, false);
  if (a.kind === 'Var' || b.kind === 'Var') {
    const [variable, other] = a.kind === 'Var' ? [a, b] : [b, a];
    if (other.kind === 'Value') return compareValues(variable, other.value, env);
    return needsBindings(other, env) ? null : evaluateOperand(other, variable, env, false);
  }
  if (setTerms.has(a.kind)) return evaluateOperand(a, b, env, true);
  if (setTerms.has(b.kind)) return evaluateOperand(b, a, env, false);
  return pairCollections(a, b, env);
}

function* solve(pairs, env, waiting = []) {
  for (let i = 0; i < pairs.length; i++) {
    const [a, b] = pairs[i];
    const result = step(resolve(a, env), resolve(b, env), env);
    if (result === null) {
      waiting = [...waiting, pairs[i]];
      continue;
    }

    const rest = pairs.slice(i + 1);
    for (const [bound, next] of result) {
      // Revisit earlier aliases as soon as a binding becomes available so
      // their first concrete value also supplies its original spelling.
      if (bound === env) yield* solve([...next, ...rest], bound, waiting);
      else yield* solve([...waiting, ...next, ...rest], bound);
    }
    return;
  }

  if (waiting.length === 0) yield env;
}

/** The environments under which both terms unify. */
export function* unifyTerms(a, b, env) {
  for (const [left, right, bound] of prepareOperands(a, b, env)) yield* solve([[left, right]], bound);
}

function matchComposite(term, value, env) {
  return unifyTerms(term, known(value), env);
}

function* evaluateEquality(call, env) {
  if (call.args.length === 2) yield* unifyTerms(call.args[0], call.args[1], env);
}

function isEquality(term) {
  return term.kind === 'Call' && term.target?.kind === 'builtin' && term.target.name === 'eq';
}

// The credited evaluator handles equality before consulting the registry.
// Intercept equality in both evaluator entry points and delegate other nodes.
extendNode('Call', (run) => function* evalCall(call, env) {
  if (!isEquality(call)) {
    yield* run(call, env);
    return;
  }
  for (const bound of evaluateEquality(call, env)) yield [true, bound];
});

extendNode('Expr', (run) => (expr, env) => (
  isEquality(expr.term) ? evaluateEquality(expr.term, env) : run(expr, env)
));

defineSpecial('eq', evaluateEquality);
defineMatch('ArrayTerm', matchComposite);
defineMatch('ObjectTerm', matchComposite);
