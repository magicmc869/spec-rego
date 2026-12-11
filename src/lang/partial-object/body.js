import { patternVars } from '../../compiler/modules/safety.js';
import { catalogueEntry } from '../../core/catalogue.js';

const orderedBodies = new WeakMap();

function bindPattern(term, bound) {
  const vars = [];
  patternVars(term, vars);
  for (const name of vars) bound.add(name);
}

function refReady(term, bound) {
  if (!termReady(term.head, bound)) return false;
  return term.path.every((seg) => {
    if (seg.kind === 'Var') {
      bound.add(seg.name);
      return true;
    }
    return termReady(seg, bound);
  });
}

function unifyReady([left, right], bound) {
  if (left.kind === 'ArrayTerm' && right.kind === 'ArrayTerm' && left.items.length === right.items.length) {
    return left.items.every((item, i) => unifyReady([item, right.items[i]], bound));
  }
  const leftBindings = new Set(bound);
  if (termReady(left, leftBindings)) {
    bindPattern(right, leftBindings);
    if (termReady(right, leftBindings)) {
      for (const name of leftBindings) bound.add(name);
      return true;
    }
  }
  if (!termReady(right, bound)) return false;
  bindPattern(left, bound);
  return termReady(left, bound);
}

function callReady(term, bound) {
  const name = term.target?.name;
  if (name === 'eq' || term.infix === '=') return unifyReady(term.args, bound);
  if (name === 'assign' || term.infix === ':=') {
    if (!termReady(term.args[1], bound)) return false;
    bindPattern(term.args[0], bound);
    return termReady(term.args[0], bound);
  }
  const arity = catalogueEntry(name)?.arity;
  if (term.args.length === arity + 1) {
    if (!term.args.slice(0, arity).every((arg) => termReady(arg, bound))) return false;
    const output = term.args[arity];
    bindPattern(output, bound);
    return termReady(output, bound);
  }
  return term.args.every((arg) => termReady(arg, bound));
}

function termReady(term, bound) {
  switch (term.kind) {
    case 'Var':
      return bound.has(term.name);
    case 'Ref':
      return refReady(term, bound);
    case 'Call':
      return callReady(term, bound);
    case 'ArrayTerm':
    case 'SetTerm':
      return term.items.every((item) => termReady(item, bound));
    case 'ObjectTerm':
      return term.entries.every(([k, v]) => termReady(k, bound) && termReady(v, bound));
    default:
      return term.kind === 'Scalar';
  }
}

function literalReady(literal, bound) {
  if (literal.kind !== 'Expr') return false;
  if (!literal.with.every(({ value }) => termReady(value, bound))) return false;
  return termReady(literal.term, literal.negated ? new Set(bound) : bound);
}

// Move expressions after the bindings they need, keeping the order of ready
// expressions. Unresolved references can wait for module resolution.
function orderBody(body) {
  const ordered = [];
  let pending = body;
  let bound = new Set(['data', 'input']);
  while (pending.length > 0) {
    const deferred = [];
    for (const literal of pending) {
      const next = new Set(bound);
      if (literalReady(literal, next)) {
        ordered.push(literal);
        bound = next;
      } else deferred.push(literal);
    }
    if (pending.length === deferred.length) return body;
    pending = deferred;
  }
  return ordered;
}

export function bodyFor(rule) {
  if (!orderedBodies.has(rule)) return rule.body;
  const cached = orderedBodies.get(rule);
  if (cached?.original === rule.body) return cached.ordered;
  const ordered = orderBody(rule.body);
  orderedBodies.set(rule, { original: rule.body, ordered });
  return ordered;
}

export function prepareBody(rule, bindings) {
  rule.body = orderBody([...rule.body, ...bindings]);
  orderedBodies.set(rule, null);
}
