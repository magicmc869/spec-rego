import { makeBuiltinRef } from '../../parser/expr.js';

function liftHeadTerm(rule, field, name) {
  const term = rule[field];
  const local = { kind: 'Var', name, text: term.text };
  const assignment = {
    kind: 'Call',
    text: term.text,
    fn: makeBuiltinRef('assign'),
    args: [local, term],
    target: null,
    infix: ':=',
  };
  rule.body = [...rule.body, { kind: 'Expr', text: term.text, term: assignment, negated: false, with: [] }];
  rule[field] = local;
}

export function prepare(rule) {
  if (rule.key.kind !== 'Var') {
    // A computed key can bind variables that the head value then uses.
    liftHeadTerm(rule, 'key', '$object_key');
  } else if (rule.value !== null && rule.value.kind !== 'Var' && rule.value.kind !== 'Scalar') {
    // A value such as input[k] can bind the variable in the key position.
    liftHeadTerm(rule, 'value', '$object_value');
  }
}
