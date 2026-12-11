// L012-assign: assignment evaluation and lexical local declarations.

import { CODES, compileErrors, regoError } from '../core/errors.js';
import { evaluate, first, match } from '../core/eval.js';
import { defineSpecial, defineStage } from '../core/registry.js';
import { ASSIGN, ROOT_DOCUMENTS } from '../core/syntax.js';
import { textOf } from '../core/text.js';
import { compareStrings } from '../core/value.js';
import { assignPattern, rootVariable } from './assign/pattern.js';

function* evaluateAssignment(call, env) {
  if (call.args.length !== 2) return;
  const [target, source] = call.args;
  if (!call.localAssignment && call.infix !== ':=') {
    for (const [, bound] of evaluate(target, env)) {
      if (first(source, bound) !== undefined) throw regoError(CODES.evalInternal, 'unsupported built-in: assign');
    }
    return;
  }
  for (const [value, bound] of evaluate(source, env)) {
    yield* match(target, value, bound);
  }
}

function newScope(state, parent = null, query = false) {
  return { state, parent, query, names: new Map() };
}

function localName(scope, name) {
  for (let level = scope; level !== null; level = level.parent) {
    if (level.names.has(name)) return level.names.get(name);
  }
  return undefined;
}

function declare(term, scope) {
  const sourceName = term.sourceName ?? term.name;
  if (sourceName.startsWith('_$')) return term;
  // The query result collector recognizes source names in the rewritten body.
  const name = scope.query ? sourceName : `_$local${scope.state.next++}`;
  scope.names.set(sourceName, name);
  return { ...term, name, sourceName };
}

function use(term, scope) {
  const name = localName(scope, term.name);
  return name === undefined || name === term.name ? term : { ...term, name, sourceName: term.name };
}

function compileError(scope, message) {
  scope.state.errors.push({ code: CODES.compile, message });
}

function isAssignment(term) {
  return term.kind === 'Call' && term.args.length === 2 &&
    (term.infix === ':=' || term.target?.kind === 'builtin' && term.target.name === ASSIGN);
}

function isUnresolvedAssignCall(term) {
  return term.kind === 'Call' && term.args.length === 2 && term.target === null &&
    term.fn.head.name === ASSIGN && term.fn.path.length === 0;
}

function prepareNode(node, query, initializer = false) {
  if (node == null || typeof node !== 'object' || node.kind === 'Scalar') return;
  if (node.kind === 'Expr' && (isAssignment(node.term) || (query && isUnresolvedAssignCall(node.term)))) {
    if (node.negated) {
      throw compileErrors([{ code: CODES.compile, message: 'cannot assign vars inside negated expression' }]);
    }
    const [target, source] = node.term.args;
    prepareNode(target, query);
    prepareNode(source, query, query);
    prepareNode(node.with, query);
    return;
  }
  if (node.kind === 'Call') {
    prepareNode(node.args, query, initializer);
    return;
  }
  const root = initializer ? rootVariable(node) : undefined;
  if (root !== undefined) {
    // The modules declaration check counts ref heads as uses of local names.
    // A bare document as a value can initialize a local with the same name.
    node.head = { ...root, name: `$document_${root.name}`, documentName: root.name };
    return;
  }
  for (const child of Object.values(node)) prepareNode(child, query, initializer);
}

function rewriteRef(term, scope, keepRoot = false) {
  if (term.head.documentName !== undefined) {
    const { documentName, ...head } = term.head;
    term = { ...term, head: { ...head, name: documentName } };
  }
  const root = term.head.kind === 'Var' && ROOT_DOCUMENTS.includes(term.head.name);
  const head = keepRoot && root ? term.head : rewriteTerm(term.head, scope);
  if (!keepRoot && root && term.path.length === 0 && localName(scope, term.head.name) !== undefined) {
    return { ...head, text: term.text };
  }
  return { ...term, head, path: term.path.map((part) => rewriteTerm(part, scope)) };
}

function rewriteCall(term, scope, topLevel = false) {
  const parts = [term.fn.head, ...term.fn.path];
  if (parts.some((part) => part.kind === 'Var' && localName(scope, part.name) !== undefined)) {
    const name = refText(term.fn);
    if (topLevel) scope.state.errors.push({ code: CODES.type, message: `undefined function ${name}` });
    else compileError(scope, `called function ${name} shadowed`);
  }
  return { ...term, args: term.args.map((arg) => rewriteTerm(arg, scope)) };
}

function refText(ref) {
  let text = ref.head.name ?? ref.head.text;
  for (const part of ref.path) {
    const value = part.kind === 'Scalar' ? part.value : undefined;
    if (typeof value === 'string' && /^[a-zA-Z_][a-zA-Z_0-9]*$/.test(value)) text += `.${value}`;
    else text += `[${value === undefined ? part.text : textOf(value)}]`;
  }
  return text;
}

function rewriteComprehension(term, scope) {
  const inner = newScope(scope.state, scope);
  rewriteBody(term.body, inner);
  if (term.kind === 'ObjectCompr') {
    return { ...term, key: rewriteTerm(term.key, inner), value: rewriteTerm(term.value, inner) };
  }
  return { ...term, term: rewriteTerm(term.term, inner) };
}

function rewriteTerm(term, scope) {
  switch (term?.kind) {
    case 'Var':
      return use(term, scope);
    case 'Ref':
      return rewriteRef(term, scope);
    case 'Call':
      return rewriteCall(term, scope);
    case 'ArrayTerm':
    case 'SetTerm':
      return { ...term, items: term.items.map((item) => rewriteTerm(item, scope)) };
    case 'ObjectTerm':
      return { ...term, entries: term.entries.map((pair) => pair.map((item) => rewriteTerm(item, scope))) };
    case 'ArrayCompr':
    case 'SetCompr':
    case 'ObjectCompr':
      return rewriteComprehension(term, scope);
    case 'Template':
      return { ...term, parts: term.parts.map((part) => typeof part === 'string' ? part : rewriteTerm(part, scope)) };
    default:
      return term;
  }
}

function rewriteWith(literal, scope) {
  literal.with = literal.with.map(({ target, value }) => ({
    target: target.kind === 'Ref' ? rewriteRef(target, scope, true) : target,
    value: rewriteTerm(value, scope),
  }));
}

function rewriteAssignment(literal, scope) {
  const call = literal.term;
  const [pattern, source] = call.args;
  const root = rootVariable(pattern);
  if (literal.negated) {
    compileError(scope, 'cannot assign vars inside negated expression');
  } else {
    // An initializer and its modifiers see the environment before declaration.
    const rhs = rewriteTerm(source, scope);
    rewriteWith(literal, scope);
    const target = assignPattern(pattern, (term) => declare(term, scope),
      (name) => compileError(scope, `cannot assign to ${name}`));
    literal.term = { ...call, args: [target, rhs], localAssignment: true };
  }
  if (root !== undefined && scope.state.inRule) {
    compileError(scope, `variables must not shadow ${root.name} (use a different variable name)`);
  }
}

function declareIteration(literal, scope) {
  const introduced = new Set();
  const bind = (term) => {
    if (introduced.has(term.name)) return use(term, scope);
    introduced.add(term.name);
    return declare(term, scope);
  };
  const key = declarePattern(literal.key, bind);
  const value = declarePattern(literal.value, bind);
  literal.key = rewriteTerm(key, scope);
  literal.value = rewriteTerm(value, scope);
}

function declarePattern(term, bind) {
  return term == null ? term : assignPattern(term, bind, () => {});
}

function rewriteLiteral(literal, scope) {
  if (literal.kind === 'Expr' && isAssignment(literal.term)) {
    rewriteAssignment(literal, scope);
    return;
  }
  rewriteWith(literal, scope);
  switch (literal.kind) {
    case 'Expr':
      literal.term = literal.term.kind === 'Call'
        ? rewriteCall(literal.term, scope, true)
        : rewriteTerm(literal.term, scope);
      break;
    case 'Some':
      literal.vars = literal.vars.map((term) => declare(term, scope));
      break;
    case 'SomeIn':
      literal.domain = rewriteTerm(literal.domain, scope);
      declareIteration(literal, scope);
      break;
    case 'Every': {
      literal.domain = rewriteTerm(literal.domain, scope);
      const inner = newScope(scope.state, scope);
      declareIteration(literal, inner);
      rewriteBody(literal.body, inner);
      break;
    }
    case 'And':
    case 'Or':
      rewriteBody(literal.left, newScope(scope.state, scope));
      rewriteBody(literal.right, newScope(scope.state, scope));
      break;
  }
}

function rewriteBody(body, scope) {
  for (const literal of body) rewriteLiteral(literal, scope);
}

function rewriteRule(rule, state) {
  for (let branch = rule; branch != null; branch = branch.else) {
    const scope = newScope(state);
    rewriteBody(branch.body, scope);
    // Rule sets refer to these rule objects, so keep their identities.
    branch.ref = { ...branch.ref, path: branch.ref.path.map((part) => rewriteTerm(part, scope)) };
    branch.key = rewriteTerm(branch.key, scope);
    branch.value = rewriteTerm(branch.value, scope);
  }
}

export function rewriteLocals(program) {
  const state = { next: 0, errors: [], inRule: true };
  const files = program.modules.map((mod, index) => [`module-${index}.rego`, mod]);
  files.sort(([a], [b]) => compareStrings(a, b));
  for (const [, mod] of files) {
    for (const rule of mod.rules) rewriteRule(rule, state);
  }
  if (state.errors.length > 0) throw compileErrors(state.errors);
  state.inRule = false;
  rewriteBody(program.query, newScope(state, null, true));
  if (state.errors.length > 0) throw compileErrors(state.errors);
}

defineSpecial(ASSIGN, evaluateAssignment);
rewriteLocals.prepare = (program) => {
  prepareNode(program.modules, false);
  prepareNode(program.query, true);
};
defineStage('locals', rewriteLocals);
