import { catalogueEntry } from '../../core/catalogue.js';
import { ASSIGN, UNIFY } from '../../core/syntax.js';
import { equal } from '../../core/value.js';

export function children(term) {
  switch (term.kind) {
    case 'Call': return term.args;
    case 'Ref': return [term.head, ...term.path];
    case 'ArrayTerm':
    case 'SetTerm': return term.items;
    case 'ObjectTerm': return term.entries.flat();
    case 'Template': return term.parts.filter((part) => typeof part !== 'string');
    default: return [];
  }
}

export function callName(term) {
  const { head, path } = term.fn;
  return [head.name ?? head.text, ...path.map((part) => part.value ?? part.text)].join('.');
}

export function variables(term, names = new Map()) {
  if (term.kind === 'Template') return names;
  if (term.kind === 'Var') names.set(term.name, term.sourceName ?? term.text ?? term.name);
  for (const child of children(term)) variables(child, names);
  return names;
}

function bindPattern(term, safe) {
  if (term.kind === 'Var') safe.add(term.name);
  if (term.kind === 'ArrayTerm') term.items.forEach((item) => bindPattern(item, safe));
  if (term.kind === 'ObjectTerm') term.entries.forEach(([, value]) => bindPattern(value, safe));
}

function termOutputs(term, safe) {
  if (term.kind === 'Template') return;
  for (const child of children(term)) termOutputs(child, safe);
  if (term.kind === 'Ref' && canEvaluate(term.head, safe)) {
    for (const part of term.path) if (part.kind === 'Var') safe.add(part.name);
  }
}

function canEvaluate(term, safe, includeTemplates = false) {
  if (term.kind === 'Template' && !includeTemplates) return true;
  if (term.kind === 'Var') return safe.has(term.name);
  return children(term).every((child) => canEvaluate(child, safe, includeTemplates));
}

function unify(left, right, safe, includeTemplates) {
  if (canEvaluate(left, safe, includeTemplates)) bindPattern(right, safe);
  if (canEvaluate(right, safe, includeTemplates)) bindPattern(left, safe);
  if (left.kind === 'ArrayTerm' && right.kind === 'ArrayTerm' && left.items.length === right.items.length) {
    left.items.forEach((item, index) => unify(item, right.items[index], safe, includeTemplates));
  }
  if (left.kind === 'ObjectTerm' && right.kind === 'ObjectTerm') {
    for (const [key, value] of left.entries) {
      if (key.kind !== 'Scalar') continue;
      const pair = right.entries.find(([other]) => other.kind === 'Scalar' && equal(key.value, other.value));
      if (pair) unify(value, pair[1], safe, includeTemplates);
    }
  }
}

function unifyOutputs(left, right, safe, includeTemplates) {
  let size;
  do {
    size = safe.size;
    unify(left, right, safe, includeTemplates);
  } while (size !== safe.size);
}

function addOutputs(literal, safe, includeTemplates) {
  if (literal.negated) return;
  if (literal.with?.some(({ value }) => !canEvaluate(value, safe))) return;
  if (literal.kind === 'SomeIn') {
    if (!canEvaluate(literal.domain, safe)) return;
    if (literal.key != null) bindPattern(literal.key, safe);
    bindPattern(literal.value, safe);
  }
  if (literal.kind !== 'Expr') return;
  const { term } = literal;
  termOutputs(term, safe);
  if (term.kind !== 'Call') return;

  const name = callName(term);
  const [left, right] = term.args;
  if (name === ASSIGN && term.args.length === 2 && canEvaluate(right, safe, includeTemplates)) bindPattern(left, safe);
  else if (name === UNIFY && term.args.length === 2) unifyOutputs(left, right, safe, includeTemplates);
  else {
    const arity = catalogueEntry(name)?.arity;
    if (term.args.length === arity + 1 &&
      term.args.slice(0, arity).every((arg) => canEvaluate(arg, safe, includeTemplates))) {
      bindPattern(term.args[arity], safe);
    }
  }
}

// Bare variables inside a hole are checked by OPA's subsequent safety pass, which
// can reorder an outer body. Its template rewrite checks other expressions earlier.
export function bodyScope(body, inherited, reorder = false) {
  const safe = new Set(inherited);
  let size;
  do {
    size = safe.size;
    for (const literal of body) addOutputs(literal, safe, reorder);
  } while (reorder && safe.size !== size);
  return safe;
}
