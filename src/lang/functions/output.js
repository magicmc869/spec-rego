import { first } from '../../core/eval.js';
import { equal, isObject } from '../../core/value.js';
import { prepareOperands } from '../unify/operands.js';
import { unifyTerms } from '../unify.js';

export const scalar = (value) => ({ kind: 'Scalar', value });

function constraint(pattern, env) {
  return { pattern, env, expected: first(pattern, env)?.[0] };
}

export function* outputPatterns(term, env) {
  if (term === null) {
    yield [null, env];
    return;
  }
  // Treat output refs and calls as operands evaluated before invoking the function.
  const outer = { kind: 'ArrayTerm', items: [term] };
  for (const [prepared, , bound] of prepareOperands(outer, scalar(true), env)) {
    const [pattern] = prepared.items;
    yield [constraint(pattern, bound), bound];
  }
}

export function accepts(output, value) {
  if (output === null) return true;
  if (output.expected !== undefined) return equal(output.expected, value);
  const matches = unifyTerms(output.pattern, scalar(value), output.env);
  const { done } = matches.next();
  matches.return();
  return !done;
}

function arrayPattern(output, index, length) {
  if (Array.isArray(output.expected) && output.expected.length === length) return scalar(output.expected[index]);
  if (output.pattern.kind === 'ArrayTerm' && output.pattern.items.length === length) return output.pattern.items[index];
  return undefined;
}

function keyValue(term, env) {
  if (term.kind === 'Scalar') return term.value;
  if (term.kind === 'Var') return env.lookup(term.name);
  return undefined;
}

function objectPattern(output, key) {
  if (key === undefined) return undefined;
  if (isObject(output.expected)) {
    const value = output.expected.get(key);
    return value === undefined ? undefined : scalar(value);
  }
  if (output.pattern.kind !== 'ObjectTerm') return undefined;
  const entry = output.pattern.entries.find(([term]) => {
    const value = keyValue(term, output.env);
    return value !== undefined && equal(value, key);
  });
  return entry?.[1];
}

function constrainChild(term, pattern, output, env, bindings) {
  return pattern === undefined ? term : constrainResult(term, constraint(pattern, output.env), env, bindings);
}

// Bind known leaves before the body and carry the corresponding output pattern
// to references or calls evaluated as part of the result term.
export function constrainResult(term, output, env, bindings) {
  if (term === null || output === null) return term;
  switch (term.kind) {
    case 'Scalar': return accepts(output, term.value) ? term : undefined;
    case 'Var':
      if (output.expected !== undefined) bindings.push([term, output.expected]);
      return term;
    case 'Ref':
    case 'Call':
      return { kind: 'ConstrainedFunctionResult', term, output };
    case 'ArrayTerm': {
      const items = term.items.map((item, i) => constrainChild(
        item, arrayPattern(output, i, term.items.length), output, env, bindings,
      ));
      return items.includes(undefined) ? undefined : { ...term, items };
    }
    case 'ObjectTerm': {
      const entries = term.entries.map(([key, value]) => [
        key, constrainChild(value, objectPattern(output, keyValue(key, env)), output, env, bindings),
      ]);
      return entries.some(([, value]) => value === undefined) ? undefined : { ...term, entries };
    }
    default:
      return term;
  }
}
