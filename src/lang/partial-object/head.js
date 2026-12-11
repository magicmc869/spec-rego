import { makeBuiltinRef } from '../../parser/expr.js';
import { prepareBody } from './body.js';

function bindTerm(term, bindings) {
  const local = { kind: 'Var', name: `$object_${bindings.length}`, text: term.text };
  const assignment = {
    kind: 'Call',
    text: term.text,
    fn: makeBuiltinRef('assign'),
    args: [local, term],
    target: null,
    infix: ':=',
  };
  bindings.push({ kind: 'Expr', text: term.text, term: assignment, negated: false, with: [] });
  return local;
}

// A reference within a collection can bind a variable used earlier in
// that collection. Evaluate those references before building the value.
function liftNestedTerms(term, bindings) {
  switch (term.kind) {
    case 'ArrayTerm':
    case 'SetTerm':
      return { ...term, items: term.items.map((item) => liftNestedTerm(item, bindings)) };
    case 'ObjectTerm':
      return {
        ...term,
        entries: term.entries.map(([k, v]) => [liftNestedTerm(k, bindings), liftNestedTerm(v, bindings)]),
      };
    case 'Ref':
      return {
        ...term,
        head: liftNestedTerm(term.head, bindings),
        path: term.path.map((seg) => liftNestedTerm(seg, bindings)),
      };
    case 'Call':
      return { ...term, args: term.args.map((arg) => liftNestedTerm(arg, bindings)) };
    default:
      return term;
  }
}

function liftNestedTerm(term, bindings) {
  const expanded = liftNestedTerms(term, bindings);
  return term.kind === 'Ref' || term.kind === 'Call' ? bindTerm(expanded, bindings) : expanded;
}

function liftTerm(term, bindings) {
  return bindTerm(liftNestedTerms(term, bindings), bindings);
}

export function prepare(rule) {
  const bindings = [];
  if (rule.key.kind !== 'Var') {
    rule.key = liftTerm(rule.key, bindings);
    rule.ref = { ...rule.ref, path: [...rule.ref.path.slice(0, -1), rule.key] };
  }
  if (rule.value !== null && rule.value.kind !== 'Var' && rule.value.kind !== 'Scalar') {
    rule.value = liftTerm(rule.value, bindings);
  }
  if (bindings.length > 0) prepareBody(rule, bindings);
}
