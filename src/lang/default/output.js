import { Env } from '../../core/env.js';
import { RegoError } from '../../core/errors.js';
import { evaluate, first, match } from '../../core/eval.js';
import { isLiteral } from './value.js';

export const scalar = (value) => ({ kind: 'Scalar', value });

function* prepareTerms(terms, env, index = 0, prepared = []) {
  if (index === terms.length) {
    yield [prepared, env];
    return;
  }
  for (const [term, bound] of prepareOutput(terms[index], env)) {
    yield* prepareTerms(terms, bound, index + 1, [...prepared, term]);
  }
}

function pairs(items) {
  const entries = [];
  for (let i = 0; i < items.length; i += 2) entries.push([items[i], items[i + 1]]);
  return entries;
}

// OPA evaluates output refs and calls as operands before invoking the
// function, including within a destructuring pattern.
export function* prepareOutput(term, env) {
  switch (term?.kind) {
    case 'Ref':
    case 'Call':
      for (const [value, bound] of evaluate(term, env)) yield [scalar(value), bound];
      break;
    case 'ArrayTerm':
    case 'SetTerm':
      for (const [items, bound] of prepareTerms(term.items, env)) yield [{ ...term, items }, bound];
      break;
    case 'ObjectTerm':
      for (const [items, bound] of prepareTerms(term.entries.flat(), env)) {
        yield [{ ...term, entries: pairs(items) }, bound];
      }
      break;
    default:
      yield [term, env];
  }
}

export function mayMatch(rule, output, env) {
  if (rule === undefined || output === null || rule.else !== null) return true;
  if (rule.value !== null && !isLiteral(rule.value)) return true;
  let head;
  try {
    head = rule.value === null ? true : first(rule.value, Env.of(env.ctx))?.[0];
  } catch (error) {
    // Leave errors in a regular head to the evaluator after its inputs and
    // body have matched.
    if (!(error instanceof RegoError)) throw error;
    return true;
  }
  if (head === undefined) return true;
  const matches = match(output, head, env);
  const result = matches.next();
  matches.return();
  return !result.done;
}
