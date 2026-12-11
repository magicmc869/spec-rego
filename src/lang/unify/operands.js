import { evaluate } from '../../core/eval.js';

function* prepareList(terms, env, pass, index = 0) {
  if (index === terms.length) {
    yield [[], env];
    return;
  }
  for (const [first, bound] of prepareTerm(terms[index], env, pass)) {
    for (const [rest, next] of prepareList(terms, bound, pass, index + 1)) {
      yield [[first, ...rest], next];
    }
  }
}

function* prepareTerm(term, env, pass, top = false) {
  switch (term.kind) {
    case 'ArrayTerm':
    case 'SetTerm':
    case 'RuntimeSetTerm':
      for (const [items, bound] of prepareList(term.items, env, pass)) yield [{ ...term, items }, bound];
      return;
    case 'ObjectTerm':
      for (const [items, bound] of prepareList(term.entries.flat(), env, pass)) {
        const entries = term.entries.map((_, i) => items.slice(2 * i, 2 * i + 2));
        yield [{ ...term, entries }, bound];
      }
      return;
    case 'Ref':
      for (const [[head, ...path], bound] of prepareList([term.head, ...term.path], env, pass)) {
        const ref = { ...term, head, path };
        if (pass === 'refs' && !top) yield* evaluated(ref, bound);
        else yield [ref, bound];
      }
      return;
    case 'Call':
      for (const [args, bound] of prepareList(term.args, env, pass)) {
        const call = { ...term, args };
        if (pass === 'calls') yield* evaluated(call, bound);
        else yield [call, bound];
      }
      return;
    case 'ArrayCompr':
    case 'ObjectCompr':
    case 'SetCompr':
      if (pass === 'refs' && !top) yield* evaluated(term, env);
      else yield [term, env];
      return;
    default:
      yield [term, env];
  }
}

function* evaluated(term, env) {
  for (const [value, bound] of evaluate(term, env)) {
    yield [{ kind: 'Scalar', value, text: term.text }, bound];
  }
}

// Calls in operands are evaluated before structural comparison. Nested refs
// likewise run before the equality, while top-level refs supply its operands.
export function* prepareOperands(a, b, env) {
  for (const [left, leftEnv] of prepareTerm(a, env, 'calls', true)) {
    for (const [right, rightEnv] of prepareTerm(b, leftEnv, 'calls', true)) {
      for (const [x, xEnv] of prepareTerm(left, rightEnv, 'refs', true)) {
        for (const [y, yEnv] of prepareTerm(right, xEnv, 'refs', true)) yield [x, y, yEnv];
      }
    }
  }
}
