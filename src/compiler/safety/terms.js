// Track which variables evaluating an operand needs and which a reference or
// pattern can bind. Each scheduling attempt starts with its own safe set.

import { catalogueEntry } from '../../core/catalogue.js';
import { isObject, keyOf } from '../../core/value.js';
import { nodeAt } from '../modules/safety.js';

const COMPREHENSIONS = new Set(['ArrayCompr', 'SetCompr', 'ObjectCompr']);

function children(term) {
  switch (term.kind) {
    case 'Ref': return [term.head, ...term.path];
    case 'Call': return term.args;
    case 'ArrayTerm':
    case 'SetTerm':
    case 'RuntimeSetTerm': return term.items;
    case 'ObjectTerm': return term.entries.flat();
    case 'Template': return term.parts.filter((part) => typeof part !== 'string');
    default: return [];
  }
}

function missingVar(term, safe, missing) {
  if (!safe.has(term.name)) missing.add(term.name);
}

function readRef(term, ctx, missing, bind) {
  const needed = new Set();
  read(term.head, ctx, needed, bind);
  for (const part of term.path) {
    if (bind && needed.size === 0 && part.kind === 'Var') ctx.safe.add(part.name);
    else read(part, ctx, needed, bind);
  }
  for (const name of needed) missing.add(name);
}

export function read(term, ctx, missing, bind = true) {
  if (term == null) return;
  if (term.kind === 'Var') missingVar(term, ctx.safe, missing);
  else if (term.kind === 'Ref') readRef(term, ctx, missing, bind);
  else if (COMPREHENSIONS.has(term.kind)) ctx.comprehension(term, ctx, missing);
  else for (const child of children(term)) read(child, ctx, missing, bind);
}

export function bindPattern(term, ctx, missing) {
  switch (term.kind) {
    case 'Var':
      ctx.safe.add(term.name);
      break;
    case 'ArrayTerm':
      for (const item of term.items) bindPattern(item, ctx, missing);
      break;
    case 'ObjectTerm':
      for (const [key, value] of term.entries) {
        read(key, ctx, missing, false);
        bindPattern(value, ctx, missing);
      }
      break;
    default:
      read(term, ctx, missing);
  }
}

function pairObjects(a, b) {
  if (a.entries.length !== b.entries.length) return null;
  if ([...a.entries, ...b.entries].some(([key]) => key.kind !== 'Scalar')) return null;
  const values = new Map(b.entries.map(([key, value]) => [keyOf(key.value), value]));
  const pairs = a.entries.map(([key, value]) => [value, values.get(keyOf(key.value))]);
  return pairs.every(([, other]) => other !== undefined) ? pairs : null;
}

function structuralPairs(a, b) {
  if (a.kind === 'ArrayTerm' && b.kind === 'ArrayTerm' && a.items.length === b.items.length) {
    return a.items.map((item, i) => [item, b.items[i]]);
  }
  if (a.kind === 'ObjectTerm' && b.kind === 'ObjectTerm') return pairObjects(a, b);
  return null;
}

function canMatch(pattern, value) {
  if (value.kind === 'Scalar') {
    if (pattern.kind === 'ArrayTerm') return Array.isArray(value.value);
    if (pattern.kind === 'ObjectTerm') return isObject(value.value);
  }
  if (value.kind === 'ArrayTerm' && pattern.kind === 'ArrayTerm') return pattern.items.length === value.items.length;
  if (value.kind === 'ObjectTerm' && pattern.kind === 'ObjectTerm') return pairObjects(pattern, value) !== null;
  return true;
}

function unifyPair(a, b, ctx, missing) {
  const pairs = structuralPairs(a, b);
  if (pairs !== null) {
    for (const [left, right] of pairs) unifyPair(left, right, ctx, missing);
    return;
  }
  const left = new Set();
  const right = new Set();
  read(a, ctx, left);
  read(b, ctx, right);
  if (left.size === 0 && canMatch(b, a)) bindPattern(b, ctx, missing);
  else if (right.size === 0 && canMatch(a, b)) bindPattern(a, ctx, missing);
  else for (const name of [...left, ...right]) missing.add(name);
}

function arityOf(target, tree) {
  if (target?.kind === 'builtin') return catalogueEntry(target.name)?.arity;
  if (target?.kind === 'function') {
    const rules = nodeAt(tree, target.path)?.rules;
    return rules?.rules[0]?.args.length ?? rules?.default?.args.length;
  }
  return undefined;
}

export function readExpression(term, ctx, missing, negated) {
  if (negated || term.kind !== 'Call') {
    read(term, ctx, missing, !negated);
    return;
  }
  const { args, target } = term;
  const name = target?.name;
  if (name === 'eq') {
    unifyPair(args[0], args[1], ctx, missing);
    return;
  }
  if (name === 'assign') {
    read(args[1], ctx, missing);
    if (missing.size === 0) bindPattern(args[0], ctx, missing);
    return;
  }
  const arity = arityOf(target, ctx.tree);
  const hasOutput = args.length === arity + 1;
  for (const arg of hasOutput ? args.slice(0, arity) : args) read(arg, ctx, missing);
  if (hasOutput && missing.size === 0) bindPattern(args[arity], ctx, missing);
}
