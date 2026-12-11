import { Env } from '../../core/env.js';
import { evalBody, evaluate, match } from '../../core/eval.js';
import { equal } from '../../core/value.js';
import { makeBuiltinRef } from '../../parser/expr.js';

const implicitTrue = { kind: 'Scalar', text: 'true', value: true };
const lifted = new WeakMap();

function extractComputations(term, computations) {
  switch (term.kind) {
    case 'Var':
    case 'Scalar':
      return term;
    case 'ArrayTerm':
    case 'SetTerm':
      return { ...term, items: term.items.map((item) => extractComputations(item, computations)) };
    case 'ObjectTerm':
      return { ...term, entries: term.entries.map((pair) => pair.map((item) => extractComputations(item, computations))) };
    default: {
      const name = `_$refHead${computations.length}`;
      const target = { kind: 'Var', text: name, name };
      computations.push({ term, target });
      return target;
    }
  }
}

function assignment({ term, target }) {
  const call = {
    kind: 'Call', text: term.text, fn: makeBuiltinRef('assign'),
    args: [target, term], target: null, infix: ':=',
  };
  return { kind: 'Expr', text: term.text, term: call, negated: false, with: [] };
}

export function liftHead(rule) {
  const computations = [];
  const path = rule.ref.path.map((term) => extractComputations(term, computations));
  const field = rule.key === null ? 'value' : 'key';
  if (rule[field] !== null) rule[field] = extractComputations(rule[field], computations);
  rule.ref = { ...rule.ref, path };
  if (computations.length === 0) return;
  lifted.set(rule, rule.body.length);
  rule.body = [...rule.body, ...computations.map(assignment)];
}

export function restoreHeadComputations(rule) {
  const start = lifted.get(rule);
  if (start === undefined) return;
  const computed = rule.body.splice(start).map(({ term: call }) => {
    const [target, term] = call.args;
    return { term, target };
  });
  lifted.set(rule, computed);
}

export function prepareHead(rule, path) {
  const set = rule.kind === 'set' || (rule.kind === 'ref' && rule.key !== null);
  const output = set ? rule.key : rule.value ?? implicitTrue;
  const computations = [...(lifted.get(rule) ?? [])];
  // Separate computed subterms from the head patterns so all segments and the
  // output share the bindings produced by refs, even inside composite keys.
  const terms = [...path, output].map((term) => extractComputations(term, computations));
  return { rule, set, terms, computations };
}

function* bindHead(head, scope, index, env, composites) {
  if (index === scope.length) {
    yield env;
    return;
  }
  const term = head.terms[index];
  const key = scope[index]?.key;
  const simple = term.kind === 'Scalar' || term.kind === 'Var';
  const pattern = term.kind === 'ArrayTerm' || term.kind === 'ObjectTerm';
  const bind = composites ? pattern : simple;
  const initial = key !== undefined && bind ? match(term, key, env) : [env];
  for (const bound of initial) yield* bindHead(head, scope, index + 1, bound, composites);
}

function* compute(computations, index, env) {
  if (index === computations.length) {
    yield env;
    return;
  }
  const { term, target } = computations[index];
  for (const [value, bound] of evaluate(term, env)) {
    for (const matched of match(target, value, bound)) yield* compute(computations, index + 1, matched);
  }
}

function* headValues(terms, scope, index, env, values) {
  if (index === terms.length) {
    yield [values.slice(0, -1), values.at(-1)];
    return;
  }
  const constraint = scope[index];
  const expected = constraint?.sameAs === undefined ? constraint?.key : values[constraint.sameAs];
  for (const [value, bound] of evaluate(terms[index], env)) {
    if (expected !== undefined && !equal(value, expected)) continue;
    values[index] = value;
    yield* headValues(terms, scope, index + 1, bound, values);
  }
}

export function* entries(head, ctx, scope) {
  const { rule, set, terms, computations } = head;
  const constraints = scope.slice(0, terms.length - Number(!set));
  for (const env of bindHead(head, constraints, 0, Env.of(ctx), false)) {
    for (const bound of evalBody(rule.body, env)) {
      for (const shaped of bindHead(head, constraints, 0, bound, true)) {
        for (const computed of compute(computations, 0, shaped)) {
          yield* headValues(terms, constraints, 0, computed, []);
        }
      }
    }
  }
}
