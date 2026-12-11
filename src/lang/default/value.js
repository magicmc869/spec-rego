import { first } from '../../core/eval.js';
import { setOf } from '../../core/value.js';

export function isLiteral(term) {
  switch (term.kind) {
    case 'Scalar': return true;
    case 'ArrayTerm':
    case 'SetTerm': return term.items.every(isLiteral);
    case 'ObjectTerm': return term.entries.every((pair) => pair.every(isLiteral));
    default: return false;
  }
}

// The core evaluator restricts set terms to scalar members. A default
// contains literal values, which can include compound members of a set.
export function defaultTerm(term, env) {
  switch (term.kind) {
    case 'ArrayTerm':
      return { ...term, items: term.items.map((item) => defaultTerm(item, env)) };
    case 'ObjectTerm':
      return { ...term, entries: term.entries.map((pair) => pair.map((item) => defaultTerm(item, env))) };
    case 'SetTerm': {
      if (!isLiteral(term)) return term;
      const items = term.items.map((item) => first(defaultTerm(item, env), env)?.[0]);
      return { kind: 'Scalar', value: setOf(items) };
    }
    default:
      return term;
  }
}
