import { CODES, regoError } from '../../core/errors.js';
import { ASSIGN, ROOT_DOCUMENTS } from '../../core/syntax.js';
import { compareStrings } from '../../core/value.js';
import { assignPattern } from './pattern.js';

const COMPREHENSIONS = new Set(['ArrayCompr', 'ObjectCompr', 'SetCompr']);

function callsAssign(term, builtinAssign) {
  if (term.kind !== 'Call') return false;
  if (term.infix === ':=' || term.target?.kind === 'builtin' && term.target.name === ASSIGN) return true;
  return builtinAssign && term.target === null && term.fn.head.name === ASSIGN && term.fn.path.length === 0;
}

export function isAssignment(term) {
  return callsAssign(term, false) && term.args.length === 2;
}

function prepareTerm(node, scope, initializer = false) {
  if (node == null || typeof node !== 'object' || node.kind === 'Scalar') return;
  if (COMPREHENSIONS.has(node.kind)) {
    const inner = bodyScope(scope);
    prepareBody(node.body, inner);
    prepareTerm([node.term, node.key, node.value], inner, initializer);
    return;
  }
  if (node.kind === 'Ref' && ROOT_DOCUMENTS.includes(node.head.name)) {
    if (node.path.length > 0) scope.indexedRoots.add(node.head.name);
    else if (initializer && scope.query) {
      // The credited declaration check sees ref heads as variable uses.
      node.head = { ...node.head, name: `$document_${node.head.name}`, documentName: node.head.name };
    }
    prepareTerm(node.path, scope, initializer);
    return;
  }
  const children = node.kind === 'Call' ? [node.fn, node.args] : Object.values(node);
  for (const child of children) prepareTerm(child, scope, initializer);
}

function validateTarget(target, scope) {
  assignPattern(target, (variable) => {
    const { name } = variable;
    if (scope.assigned.has(name)) throw regoError(CODES.compile, `var ${name} assigned above`);
    if (ROOT_DOCUMENTS.includes(name) && scope.indexedRoots.has(name)) {
      throw regoError(CODES.compile, `var ${name} referenced above`);
    }
    scope.assigned.add(name);
    return variable;
  }, (type) => {
    throw regoError(CODES.compile, `cannot assign to ${type}`);
  });
}

function bodyScope(options) {
  return { query: options.query, builtinAssign: options.builtinAssign, indexedRoots: new Set(), assigned: new Set() };
}

function prepareLiteral(literal, scope) {
  if (literal.kind !== 'Expr') {
    prepareTerm(literal.domain, scope);
    for (const body of [literal.body, literal.left, literal.right]) {
      if (body !== undefined) prepareBody(body, bodyScope(scope));
    }
    return;
  }
  const { term } = literal;
  const assign = callsAssign(term, scope.builtinAssign);
  if (assign && literal.negated) throw regoError(CODES.compile, 'cannot assign vars inside negated expression');
  for (const { value } of literal.with) prepareTerm(value, scope);
  if (assign && term.args.length === 2) {
    const [target, source] = term.args;
    prepareTerm(source, scope, true);
    validateTarget(target, scope);
    // The credited resolver only discovers locals from infix assignments.
    term.infix = ':=';
  } else {
    for (const { target } of literal.with) prepareTerm(target, scope);
    prepareTerm(term, scope);
  }
}

function prepareBody(body, scope) {
  for (const literal of body) prepareLiteral(literal, scope);
}

function packageKey(mod) {
  return JSON.stringify(mod.package.path.map((segment) => segment.value));
}

function* ruleBranches(rule) {
  for (let branch = rule; branch != null; branch = branch.else) yield branch;
}

export function prepareAssignments(program) {
  const ordered = program.modules.map((mod, index) => [`module-${index}.rego`, mod]);
  ordered.sort(([a], [b]) => compareStrings(a, b));
  const packagesWithAssign = new Set(program.modules
    .filter((mod) => mod.rules.some((rule) => rule.ref.head.name === ASSIGN)).map(packageKey));
  for (const [, mod] of ordered) {
    const importsAssign = mod.imports?.some((entry) => (entry.alias ?? entry.path.path.at(-1)?.value) === ASSIGN);
    const builtinAssign = !packagesWithAssign.has(packageKey(mod)) && !importsAssign;
    for (const rule of mod.rules) {
      for (const branch of ruleBranches(rule)) {
        const scope = bodyScope({ query: false, builtinAssign });
        prepareTerm([branch.ref.path, branch.key, branch.value], scope);
        prepareBody(branch.body, bodyScope(scope));
      }
    }
  }
  prepareBody(program.query, bodyScope({ query: true, builtinAssign: true }));
}
