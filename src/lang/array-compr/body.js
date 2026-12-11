import { evalLiteral, evaluate, match } from '../../core/eval.js';
import { defineNode } from '../../core/registry.js';

const prepared = new WeakMap();

function isPattern(term) {
  return term.kind === 'ArrayTerm' || term.kind === 'ObjectTerm';
}

function hasUnbound(term, env) {
  switch (term.kind) {
    case 'Var': return !env.isBound(term.name);
    case 'ArrayTerm': return term.items.some((item) => hasUnbound(item, env));
    case 'ObjectTerm': return term.entries.some(([, value]) => hasUnbound(value, env));
    default: return false;
  }
}

function* evaluatePatternRef(node, env, start = 0) {
  const index = node.path.findIndex((part, i) => i >= start && isPattern(part) && hasUnbound(part, env));
  if (index === -1) {
    yield* evaluate({ ...node, kind: 'Ref' }, env);
    return;
  }

  // Let the ordinary reference evaluator enumerate candidate keys in Rego order.
  // Match each key before evaluating the remaining path with the new bindings.
  const name = Symbol();
  const path = node.path.slice();
  path[index] = { kind: 'Var', name };
  const candidates = { ...node, kind: 'Ref', path: path.slice(0, index + 1) };
  for (const [, candidate] of evaluate(candidates, env)) {
    for (const bound of match(node.path[index], candidate.lookup(name), candidate)) {
      yield* evaluatePatternRef({ ...node, path }, bound, index + 1);
    }
  }
}

function* evaluateNegation(literal, env) {
  for (const _ of evalLiteral(literal.inner, env)) return;
  yield env;
}

function prepareNode(node) {
  if (!node || typeof node !== 'object') return node;
  if (node.kind === 'Scalar' || node.kind === 'ArrayCompr') return node;
  if (Array.isArray(node)) return node.map(prepareNode);
  const result = Object.fromEntries(Object.entries(node).map(([key, child]) => [
    key, key === 'target' ? child : prepareNode(child),
  ]));
  if (result.kind === 'Ref' && result.path.some(isPattern)) result.kind = 'ArrayComprPatternRef';
  if (result.kind === 'Expr' && result.negated) {
    return {
      ...result,
      kind: 'ArrayComprNegation',
      negated: false,
      inner: { ...result, negated: false, with: [] },
    };
  }
  return result;
}

export function prepareComprehension(node) {
  if (!prepared.has(node)) {
    // Keep the original node kinds available to name resolution and local rewriting.
    prepared.set(node, { term: prepareNode(node.term), body: prepareNode(node.body) });
  }
  return prepared.get(node);
}

defineNode('ArrayComprPatternRef', evaluatePatternRef);
defineNode('ArrayComprNegation', evaluateNegation);
