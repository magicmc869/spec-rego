import { CODES, RegoError, compileErrors } from '../../core/errors.js';
import { ROOT_DOCUMENTS } from '../../core/syntax.js';
import { compareStrings } from '../../core/value.js';

const children = new Map([
  ['Expr', ['term']],
  ['Ref', ['head', 'path']],
  ['Call', ['fn', 'args']],
  ['ArrayTerm', ['items']],
  ['SetTerm', ['items']],
  ['ObjectTerm', ['entries']],
  ['ArrayCompr', ['body', 'term']],
  ['SetCompr', ['body', 'term']],
  ['ObjectCompr', ['body', 'key', 'value']],
  ['SomeIn', ['domain', 'key', 'value']],
  ['Every', ['domain', 'body']],
  ['And', ['left', 'right']],
  ['Or', ['left', 'right']],
  ['Template', ['parts']],
]);

const rootLocals = new Map(ROOT_DOCUMENTS.map((name) => [name, `\0some_${name}`]));
const rootNames = new Map([...rootLocals].map(([name, local]) => [local, name]));

function rewriteChildren(node, rewrite) {
  if (Array.isArray(node)) {
    for (let index = 0; index < node.length; index++) node[index] = rewrite(node[index]);
    return node;
  }
  for (const field of children.get(node?.kind) ?? []) node[field] = rewrite(node[field], field);
  for (const modifier of node?.with ?? []) modifier.value = rewrite(modifier.value, 'with');
  return node;
}

function scopeOf(report, parent = null) {
  return { report, parent, seen: new Map(), declarations: new Map() };
}

function declarationOf(scope, name) {
  for (let local = scope; local !== null; local = local.parent) {
    if (local.declarations.has(name)) return local.declarations.get(name);
  }
  return undefined;
}

function readVar(term, scope) {
  if (!scope.seen.has(term.name)) scope.seen.set(term.name, 'referenced above');
  const declaration = declarationOf(scope, term.name);
  if (declaration == null) return term;
  declaration.used = true;
  const local = rootLocals.get(term.name);
  return local === undefined ? term : { ...term, name: local };
}

const scopes = new Set(['ArrayCompr', 'SetCompr', 'ObjectCompr', 'Every', 'And', 'Or']);

function inspectTerm(node, scope) {
  if (node?.kind === 'Var') return readVar(node, scope);
  if (scopes.has(node?.kind)) return inspectNested(node, scope);
  rewriteChildren(node, (child, field) => field === 'fn'
    ? rewriteChildren(child, (part) => inspectTerm(part, scope))
    : inspectTerm(child, scope));
  if (node?.kind === 'Ref' && node.path.length === 0 && rootNames.has(node.head.name)) {
    return { ...node.head, text: node.text };
  }
  return node;
}

function inspectNested(node, scope) {
  const inner = scopeOf(scope.report, scope);
  if (node.kind === 'Every') noteIteration(node, inner);
  return rewriteChildren(node, (child, field) => {
    if (field === 'body') return inspectBody(child, inner);
    if (field === 'left' || field === 'right') return inspectBody(child, scopeOf(scope.report, scope));
    return inspectTerm(child, field === 'domain' || field === 'with' ? scope : inner);
  });
}

function recordDeclaration(term, scope) {
  const prior = scope.seen.get(term.name);
  if (prior !== undefined) {
    const message = prior === 'argument' ? `arg ${term.name} redeclared` : `var ${term.name} ${prior}`;
    scope.report.conflicts.push({ code: CODES.compile, message });
    return undefined;
  }
  const declaration = { text: term.text, used: false };
  scope.seen.set(term.name, 'declared above');
  scope.declarations.set(term.name, declaration);
  scope.report.declarations.push(declaration);
  const local = rootLocals.get(term.name);
  return local === undefined ? term : { ...term, name: local };
}

function notePattern(node, use) {
  if (node?.kind === 'Var') use(node.name);
  else rewriteChildren(node, (child) => notePattern(child, use));
  return node;
}

function hideDeclaration(name, scope, reason) {
  if (scope.declarations.get(name) != null) {
    scope.report.conflicts.push({ code: CODES.compile, message: `var ${name} declared above` });
  }
  scope.seen.set(name, reason);
  scope.declarations.set(name, null);
}

function noteIteration(literal, scope) {
  notePattern([literal.key, literal.value], (name) => hideDeclaration(name, scope, 'declared above'));
}

function inspectAssignment(literal, scope) {
  const [pattern, source] = literal.term.args;
  literal.term.args[1] = inspectTerm(source, scope);
  for (const modifier of literal.with) modifier.value = inspectTerm(modifier.value, scope);
  notePattern(pattern, (name) => hideDeclaration(name, scope, 'assigned above'));
}

function inspectDeclaration(literal, scope) {
  for (let index = 0; index < literal.vars.length; index++) {
    const term = recordDeclaration(literal.vars[index], scope);
    if (term === undefined) return;
    literal.vars[index] = term;
  }
}

function inspectBody(body, scope) {
  for (const literal of body) {
    switch (literal.kind) {
      case 'Some':
        inspectDeclaration(literal, scope);
        break;
      case 'SomeIn':
        literal.domain = inspectTerm(literal.domain, scope);
        for (const modifier of literal.with) modifier.value = inspectTerm(modifier.value, scope);
        noteIteration(literal, scope);
        break;
      default:
        if (literal.kind === 'Expr' && literal.term.infix === ':=') inspectAssignment(literal, scope);
        else inspectTerm(literal, scope);
    }
  }
  return body;
}

function inspectRule(rule, report) {
  const scope = scopeOf(report);
  notePattern(rule.args, (name) => scope.seen.set(name, 'argument'));
  inspectBody(rule.body, scope);
  rule.ref.path = inspectTerm(rule.ref.path, scope);
  rule.key = inspectTerm(rule.key, scope);
  rule.value = inspectTerm(rule.value, scope);
}

function* orderedBranches(modules) {
  const files = modules.map((mod, index) => [`module-${index}.rego`, mod]);
  files.sort(([a], [b]) => compareStrings(a, b));
  for (const [, mod] of files) {
    for (const rule of mod.rules) {
      for (let branch = rule; branch != null; branch = branch.else) yield branch;
    }
  }
}

function reportOf() {
  return { conflicts: [], declarations: [] };
}

function checkReport(report) {
  if (report.conflicts.length > 0) throw compileErrors(report.conflicts);
  const errors = report.declarations.filter(({ used }) => !used).map(({ text }) => ({
    code: CODES.compile,
    message: `declared var ${text} unused`,
  }));
  if (errors.length > 0) throw compileErrors(errors);
}

const swappedComparisons = new Map([
  ['eq', 'equal'],
  ['equal', 'equal'],
  ['neq', 'neq'],
  ['lt', 'gt'],
  ['lte', 'gte'],
  ['gt', 'lt'],
  ['gte', 'lte'],
]);

function orderComparison(node, declared) {
  const operation = swappedComparisons.get(node.target?.name);
  if (operation === undefined || node.target.kind !== 'builtin') return;
  const [left, right, ...output] = node.args;

  // This reference can bind the declared key before the comparison reads it.
  if (bindsKey(right, left, declared)) node.args = [right, left, ...output];
  else if (node.target.name !== 'eq' || !bindsKey(left, right, declared)) return;
  node.target = { ...node.target, name: operation };
}

function bindsKey(ref, variable, declared) {
  return ref.kind === 'Ref' && variable.kind === 'Var' && declared.has(variable.name) &&
    ref.path.some((part) => part.kind === 'Var' && part.name === variable.name);
}

function lower(node, declared, query = false) {
  if (node?.kind === 'Some') {
    for (const term of node.vars) declared.add(query ? rootNames.get(term.name) ?? term.name : term.name);
    return node;
  }
  const localRef = query && node?.kind === 'Ref' && rootNames.has(node.head.name);
  rewriteChildren(node, (child) => lower(child, declared, query));
  if (node?.kind === 'Call') orderComparison(node, declared);
  if (localRef) node.head = { ...node.head, kind: 'SomeRoot' };
  if (query && node?.kind === 'Var' && rootNames.has(node.name)) node.name = rootNames.get(node.name);
  return node;
}

function remapError(error) {
  if (!(error instanceof RegoError)) throw error;
  const errors = error.errors.map(({ code, message }) => {
    for (const [local, name] of rootNames) message = message.replaceAll(local, name);
    return { code, message };
  });
  if (errors.every(({ message }, index) => message === error.errors[index].message)) throw error;
  throw compileErrors(errors);
}

function contains(node, predicate) {
  if (Array.isArray(node)) return node.some((child) => contains(child, predicate));
  if (predicate(node)) return true;
  return (children.get(node?.kind) ?? []).some((field) => contains(node[field], predicate)) ||
    node?.with?.some(({ value }) => contains(value, predicate)) === true;
}

const isSome = (node) => node?.kind === 'Some';

function exposeModifierLocals(literal, declared) {
  if (literal.kind !== 'Expr' || literal.negated || literal.with.length === 0) return;
  const parts = literal.with.map(({ value }) => value);
  if (contains(parts, (node) => node?.kind === 'Var' && declared.has(node.name))) {
    // Make the replacement's variables visible to query capture along with the value term.
    literal.term = { kind: 'SomeCapture', text: literal.term.text, term: literal.term, parts };
  }
}

export function compileSome(program, runStages) {
  const rules = [...orderedBranches(program.modules)].filter((rule) =>
    contains([rule.body, rule.ref.path, rule.key, rule.value], isSome));
  const queryHasSome = contains(program.query, isSome);
  if (rules.length === 0 && !queryHasSome) {
    runStages(program);
    return;
  }

  const moduleReport = reportOf();
  for (const rule of rules) inspectRule(rule, moduleReport);
  checkReport(moduleReport);
  if (queryHasSome) {
    const report = reportOf();
    inspectBody(program.query, scopeOf(report));
    checkReport(report);
  }

  try {
    runStages(program);
  } catch (error) {
    remapError(error);
  }

  for (const rule of rules) {
    const declared = new Set();
    lower(rule.body, declared);
    lower(rule.ref.path, declared);
    lower(rule.key, declared);
    lower(rule.value, declared);
  }
  if (queryHasSome) {
    const declared = new Set();
    lower(program.query, declared, true);
    for (const literal of program.query) exposeModifierLocals(literal, declared);
    program.query = program.query.filter((literal) => !isSome(literal));
  }
}
