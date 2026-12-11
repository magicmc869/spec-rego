// L032-declarations: validate local declarations in source order.

import { CODES, compileErrors } from '../core/errors.js';
import { defineStage, hookOf } from '../core/registry.js';
import { ASSIGN } from '../core/syntax.js';
import { compareStrings } from '../core/value.js';
import { assignmentTargets, isDocumentRoot, orderedEntries } from './declarations/pattern.js';

const CLOSURES = new Set(['ArrayCompr', 'SetCompr', 'ObjectCompr']);
const ERROR_LIMIT = 10;
const PRIOR_OCCURRENCE = new Map([
  ['use', (name) => `var ${name} referenced above`],
  ['assignment', (name) => `var ${name} assigned above`],
  ['declaration', (name) => `var ${name} declared above`],
  ['argument', (name) => `arg ${name} redeclared`],
]);

function scopeOf(errors, parent = null, builtinAssign = parent?.builtinAssign ?? true) {
  return { errors, parent, builtinAssign, occurrences: new Map() };
}

function variableName(term) {
  const name = term.sourceName ?? term.name;
  return name === '_' || name.startsWith('_$') ? undefined : name;
}

function reference(term, scope) {
  const name = variableName(term);
  if (name === undefined) return;
  for (let current = scope; current !== null; current = current.parent) {
    if (current.occurrences.has(name)) return;
  }
  scope.occurrences.set(name, 'use');
}

function declare(name, scope, kind) {
  if (name === undefined) return true;
  const previous = scope.occurrences.get(name);
  if (previous === undefined) {
    scope.occurrences.set(name, kind);
    return true;
  }
  report(scope, PRIOR_OCCURRENCE.get(previous)(name));
  return false;
}

function report(scope, message) {
  scope.errors.push({ code: CODES.compile, message });
}

function* patternVariables(pattern, roots = false) {
  if (pattern == null) return;
  switch (pattern.kind) {
    case 'Var':
      yield variableName(pattern);
      break;
    case 'Ref':
      if (roots && isDocumentRoot(pattern)) yield variableName(pattern.head);
      break;
    case 'ArrayTerm':
      for (const item of pattern.items) yield* patternVariables(item, roots);
      break;
    case 'ObjectTerm':
      for (const [, value] of orderedEntries(pattern)) yield* patternVariables(value, roots);
      break;
  }
}

function isAssignment(term, scope) {
  return term.kind === 'Call' && term.args.length === 2 &&
    (term.infix === ':=' || term.target?.name === ASSIGN ||
      scope.builtinAssign && term.target === null && term.fn.head.name === ASSIGN && term.fn.path.length === 0);
}

function visitTerm(term, scope) {
  if (term == null || typeof term === 'string') return;
  if (Array.isArray(term)) {
    for (const child of term) visitTerm(child, scope);
    return;
  }
  if (CLOSURES.has(term.kind)) {
    const child = scopeOf(scope.errors, scope);
    visitBody(term.body, child);
    visitTerm([term.term, term.key, term.value], child);
    return;
  }
  switch (term.kind) {
    case 'Var':
      reference(term, scope);
      break;
    case 'Ref':
      // A bare root document is a value. The head of an indexed ref is a variable occurrence.
      if (!isDocumentRoot(term)) visitTerm([term.head, term.path], scope);
      break;
    case 'Call':
      visitTerm([term.fn.head, term.fn.path, term.args], scope);
      break;
    case 'ArrayTerm':
    case 'SetTerm':
      visitTerm(term.items, scope);
      break;
    case 'ObjectTerm':
      visitTerm(orderedEntries(term), scope);
      break;
    case 'Template':
      for (const part of term.parts) visitTerm(part, scopeOf(scope.errors, scope));
      break;
  }
}

function visitExpression(literal, scope) {
  const { term } = literal;
  if (!isAssignment(term, scope)) {
    visitTerm(term, scope);
    visitModifiers(literal, scope);
    return;
  }
  if (literal.negated) {
    report(scope, 'cannot assign vars inside negated expression');
    return;
  }
  const [pattern, initializer] = term.args;
  visitTerm(initializer, scope);
  for (const { value } of literal.with) visitTerm(value, scope);
  assignmentTargets(pattern,
    (target) => declare(variableName(target), scope, 'assignment'),
    (type) => report(scope, `cannot assign to ${type}`));
}

function visitModifiers(literal, scope) {
  for (const { target, value } of literal.with) visitTerm([target, value], scope);
}

function visitSomeIn(literal, scope) {
  const names = new Set([...patternVariables(literal.key), ...patternVariables(literal.value)]);
  names.delete(undefined);
  const domain = new Set();
  collectNames(literal.domain, domain);
  const conflicts = [...names].filter((name) => domain.has(name)).sort(compareStrings);
  for (const name of conflicts) {
    report(scope, `var ${name} assigned before`);
  }
  if (conflicts.length > 0) return;
  for (const name of [...names].sort(compareStrings)) {
    if (!declare(name, scope, 'declaration')) return;
  }
  visitTerm([literal.domain, literal.key, literal.value], scope);
  visitModifiers(literal, scope);
}

function collectNames(term, names) {
  if (term == null || typeof term === 'string' || CLOSURES.has(term.kind)) return;
  if (Array.isArray(term)) {
    for (const child of term) collectNames(child, names);
    return;
  }
  if (term.kind === 'Var') {
    const name = variableName(term);
    if (name !== undefined) names.add(name);
    return;
  }
  if (isDocumentRoot(term)) return;
  collectNames([term.head, term.path, term.fn, term.args, term.items, term.entries, term.parts], names);
}

function visitEvery(literal, scope) {
  visitTerm(literal.domain, scope);
  const child = scopeOf(scope.errors, scope);
  for (const term of [literal.key, literal.value]) {
    for (const name of patternVariables(term, true)) {
      if (!declare(name, child, 'declaration')) return;
    }
  }
  visitBody(literal.body, child);
  visitModifiers(literal, child);
}

function visitLogic(literal, scope) {
  const children = [literal.left, literal.right].map((body) => {
    const child = scopeOf(scope.errors, scope);
    visitBody(body, child);
    return child;
  });
  if (!literal.negated) {
    // The surrounding expression sees unresolved references from both operands.
    for (const { occurrences } of children) {
      for (const [name, kind] of occurrences) {
        if (kind === 'use' && !scope.occurrences.has(name)) scope.occurrences.set(name, kind);
      }
    }
  }
  visitModifiers(literal, scope);
}

function visitBody(body, scope) {
  for (const literal of body) {
    switch (literal.kind) {
      case 'Expr':
        visitExpression(literal, scope);
        break;
      case 'Some':
        for (const term of literal.vars) {
          if (!declare(variableName(term), scope, 'declaration')) break;
        }
        break;
      case 'SomeIn':
        visitSomeIn(literal, scope);
        break;
      case 'Every':
        visitEvery(literal, scope);
        break;
      case 'And':
      case 'Or':
        visitLogic(literal, scope);
        break;
    }
  }
}

function visitRule(rule, errors, builtinAssign) {
  const args = new Set();
  collectNames(rule.args, args);
  for (let branch = rule; branch != null; branch = branch.else) {
    const path = branch.kind === 'object' ? branch.ref.path.slice(0, -1) : branch.ref.path;
    // Head comprehensions have their own lexical scope before the rule body is checked.
    visitTerm([branch.args, path, branch.key, branch.value], scopeOf(errors, null, builtinAssign));
    const scope = scopeOf(errors, null, builtinAssign);
    for (const name of args) scope.occurrences.set(name, 'argument');
    visitBody(branch.body, scope);
  }
}

function throwErrors(errors, limitReached) {
  if (limitReached) {
    throw compileErrors([...errors.slice(0, ERROR_LIMIT), { code: CODES.compile, message: 'error limit reached' }]);
  }
  if (errors.length > 0) throw compileErrors(errors);
}

function packageKey(mod) {
  return JSON.stringify(mod.package.path.map((segment) => segment.value));
}

function importsAssign(mod) {
  return mod.imports.some(({ alias, path }) => (alias ?? path.path.at(-1)?.value) === ASSIGN);
}

export function checkDeclarations(program) {
  const errors = [];
  const files = program.modules.map((mod, i) => [`module-${i}.rego`, mod]);
  files.sort(([a], [b]) => compareStrings(a, b));
  const packagesWithAssign = new Set(program.modules
    .filter((mod) => mod.rules.some((rule) => rule.ref.head.name === ASSIGN)).map(packageKey));
  for (const [, mod] of files) {
    const builtinAssign = !packagesWithAssign.has(packageKey(mod)) && !importsAssign(mod);
    for (const rule of mod.rules) visitRule(rule, errors, builtinAssign);
  }
  throwErrors(errors, errors.length >= ERROR_LIMIT);

  visitBody(program.query, scopeOf(errors));
  throwErrors(errors, errors.length > ERROR_LIMIT);
}

function finishDeclarations(program) {
  hookOf('some-usage')?.(program);
  // Plain declarations establish names during compilation and emit no query expression.
  program.query = program.query.filter((literal) => literal.kind !== 'Some');
}

finishDeclarations.prepare = checkDeclarations;
defineStage('declarations', finishDeclarations);
