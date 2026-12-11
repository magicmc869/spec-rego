import { compareStrings } from '../../core/value.js';

function scopeOf(parent = null) {
  return { parent, names: new Map(), referenced: new Set() };
}

function renameRead(term, scope) {
  scope.referenced.add(term.name);
  for (let current = scope; current !== null; current = current.parent) {
    const local = current.names.get(term.name);
    if (local === undefined) continue;
    local.used = true;
    term.name = local.name;
    return;
  }
}

function declare(term, scope, state, reason) {
  const source = term.name;
  if (source.startsWith('_$')) return;
  const earlier = scope.names.get(source);
  if (earlier !== undefined || scope.referenced.has(source)) {
    const prior = earlier?.reason ?? 'referenced';
    state.conflicts.push(`var ${source} ${prior} above`);
    return;
  }
  const name = `_$every${state.next++}`;
  scope.names.set(source, { name, reason, used: false });
  term.name = name;
}

function visitPattern(term, onVar) {
  if (term === null || term === undefined) return;
  if (term.kind === 'Var') onVar(term);
  else if (term.kind === 'ArrayTerm' || term.kind === 'SetTerm') {
    for (const item of term.items) visitPattern(item, onVar);
  } else if (term.kind === 'ObjectTerm') {
    for (const [, value] of term.entries) visitPattern(value, onVar);
  }
}

function visitNode(node, scope, state) {
  if (node === null || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const part of node) visitNode(part, scope, state);
  } else if (node.kind === 'Every') {
    visitEvery(node, scope, state);
  } else if (node.kind === 'Var') {
    renameRead(node, scope);
  } else if (node.kind !== 'Scalar') {
    for (const [field, child] of Object.entries(node)) {
      if (field !== 'fn' && field !== 'target') visitNode(child, scope, state);
    }
  }
}

function visitScopedLiteral(literal, scope, state) {
  const declarePattern = (pattern, reason) => visitPattern(pattern, (term) => declare(term, scope, state, reason));
  if (literal.kind === 'Some') {
    for (const term of literal.vars) declarePattern(term, 'declared');
  } else if (literal.kind === 'SomeIn') {
    visitNode(literal.domain, scope, state);
    visitNode(literal.with, scope, state);
    declarePattern(literal.key, 'declared');
    declarePattern(literal.value, 'declared');
  } else if (literal.kind === 'Expr' && literal.term.infix === ':=') {
    const [pattern, source] = literal.term.args;
    visitNode(source, scope, state);
    visitNode(literal.with, scope, state);
    declarePattern(pattern, 'assigned');
  } else {
    visitNode(literal, scope, state);
  }
}

function visitEvery(node, outer, state) {
  visitNode(node.domain, outer, state);
  visitNode(node.with, outer, state);
  node.notBody = state.notBody;
  const inner = scopeOf(outer);
  const previousConflicts = state.conflicts.length;
  const binders = [node.key, node.value].filter((term) => term !== null);
  const sourceNames = binders.map((term) => term.name);
  for (const term of binders) declare(term, inner, state, 'declared');
  for (const literal of node.body) visitScopedLiteral(literal, inner, state);
  if (state.conflicts.length !== previousConflicts || state.unused.length !== 0) return;
  state.unused = sourceNames.filter((name) => inner.names.get(name)?.used === false)
    .map((name) => `declared var ${name} unused`);
}

function extendedNegation({ path }) {
  const [first, second] = path.path.map((segment) => segment.value);
  return path.head.name === 'future' && first === 'keywords' && (second === 'not' || second === undefined) ||
    path.head.name === 'rego' && first === 'v2';
}

// Resolve the quantifier's declarations before package and import name resolution.
export function scopeEvery({ modules, query }) {
  const state = { next: 0, conflicts: [], unused: [], notBody: false };
  const unused = [];
  const ordered = modules.map((module, index) => ({ module, file: `module-${index}.rego` }));
  ordered.sort((a, b) => compareStrings(a.file, b.file));
  for (const { module } of ordered) {
    state.notBody = module.imports.some(extendedNegation);
    for (const rule of module.rules) {
      visitNode(rule, scopeOf(), state);
      unused.push(...state.unused);
      state.unused = [];
    }
  }
  state.notBody = false;
  visitNode(query, scopeOf(), state);
  return [...state.conflicts, ...unused, ...state.unused];
}
