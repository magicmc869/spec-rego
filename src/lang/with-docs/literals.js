import { evalLiteral, evaluate, match } from '../../core/eval.js';
import { extendNode } from '../../core/registry.js';
import { isObject } from '../../core/value.js';
import { hasDocumentScope } from './data.js';

function* matchObjectRef(ref, object, env) {
  for (const [value, bound] of evaluate(ref, env)) yield* match(object, value, bound);
}

// The credited evaluator delegates general object unification to L013. Rules
// reading a scoped document can still match an object using the core matcher.
extendNode('Expr', (evaluateExpr) => (literal, env) => {
  const { term } = literal;
  if (hasDocumentScope(env.ctx) && term.target?.name === 'eq') {
    const [left, right] = term.args;
    if (left.kind === 'Ref' && right.kind === 'ObjectTerm') return matchObjectRef(left, right, env);
    if (right.kind === 'Ref' && left.kind === 'ObjectTerm') return matchObjectRef(right, left, env);
  }
  return evaluateExpr(literal, env);
});

function* enumeratePairs(literal, env) {
  const { domain, key, value } = literal;
  for (const [document, bound] of evaluate(domain, env)) {
    if (!isObject(document)) {
      yield* evalLiteral({ ...literal, domain: { kind: 'Scalar', value: document } }, bound);
      continue;
    }
    for (const [k, v] of document) {
      for (const matched of match(key, k, bound)) yield* match(value, v, matched);
    }
  }
}

export function* evalDocumentLiteral(literal, env) {
  if (literal.negated) {
    const inner = evalDocumentLiteral({ ...literal, negated: false }, env);
    const any = !inner.next().done;
    inner.return();
    if (!any) yield env;
  } else if (literal.kind === 'SomeIn' && literal.key !== null) {
    yield* enumeratePairs(literal, env);
  } else {
    yield* evalLiteral(literal, env);
  }
}
