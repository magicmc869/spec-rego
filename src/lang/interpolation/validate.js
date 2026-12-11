import { catalogueEntry } from '../../core/catalogue.js';
import { compileErrors, CODES } from '../../core/errors.js';
import { builtinOf, stageOf } from '../../core/registry.js';
import { ASSIGN } from '../../core/syntax.js';
import { compareStrings } from '../../core/value.js';
import { CAPTURE } from './parse.js';
import { bodyScope, callName, children, variables } from './scope.js';

export const TEMPLATE_BUILTIN = 'internal.template_string';
const ROOTS = ['input', 'data'];

function report(errors, code, message) {
  errors.push({ code, message });
}

function checkCall(term, errors, inHole, literalCall) {
  const { target } = term;
  const name = target?.name ?? callName(term);
  if (!inHole && name !== TEMPLATE_BUILTIN) return;
  if (target?.kind === 'function') return;
  const builtin = catalogueEntry(name);
  if (builtin === undefined) {
    if (stageOf('functions') === undefined) report(errors, CODES.type, `undefined function ${name}`);
    return;
  }
  const arity = term.args.length;
  const maxArity = builtin.arity + Number(literalCall);
  if ((arity < builtin.arity || arity > maxArity) && stageOf('types') === undefined) {
    report(errors, CODES.type, `${name}: arity mismatch`);
  } else if (name === TEMPLATE_BUILTIN &&
    ['Scalar', 'ObjectTerm', 'SetTerm', 'ObjectCompr', 'SetCompr', 'Template'].includes(term.args[0]?.kind)) {
    report(errors, CODES.type, `${name}: invalid argument(s)`);
  }
}

function checkHole(part, scope, errors) {
  const term = part[CAPTURE] ? part.body[0].term.args[1] : part;
  if (term.kind === 'Call') {
    const name = term.target?.name ?? callName(term);
    if (name === 'walk' || builtinOf(name)?.relation !== undefined) {
      report(errors, CODES.compile, `illegal call to relation built-in '${name}' that may cause multiple outputs`);
      return;
    }
  }
  if (term.kind === 'Var') {
    if (stageOf('safety') === undefined && !scope.eventual.has(term.name)) {
      report(errors, CODES.unsafeVar, `var ${term.sourceName ?? term.text} is unsafe`);
    }
  } else {
    const names = [...variables(term)].filter(([name]) => !scope.safe.has(name));
    names.sort(([a], [b]) => compareStrings(a, b));
    for (const [, source] of names) report(errors, CODES.compile, `var ${source} is undeclared`);
  }
  inspectTerm(term, scope, errors, true);
  if (part[CAPTURE]) {
    const modifiers = part.body[0].with;
    inspectModifiers(modifiers, scope, errors);
    for (const { value } of modifiers) checkModifierValues(value, scope.eventual, errors);
  }
}

function checkModifierValues(term, safe, errors) {
  if (term.kind === 'Var' && !safe.has(term.name)) {
    report(errors, CODES.unsafeVar, `var ${term.sourceName ?? term.text} is unsafe`);
  }
  if (['ArrayTerm', 'ObjectTerm', 'SetTerm'].includes(term.kind)) {
    for (const child of children(term)) checkModifierValues(child, safe, errors);
  }
}

function inspectTerm(term, scope, errors, inHole = false, literalCall = false) {
  if (term == null) return;
  if ((term.kind === 'Ref' ? term.head : term.fn?.head)?.kind === 'Template') {
    report(errors, CODES.parse, 'illegal ref (head cannot be templatestring)');
    return;
  }
  switch (term.kind) {
    case 'Template':
      term.parts = term.parts.map((part) => {
        if (typeof part === 'string') return part;
        const original = part[CAPTURE] ? part.body[0].term.args[1] : part;
        // Name resolution has distinguished a local variable from a rule reference.
        const isLocal = original.kind === 'Var';
        checkHole(isLocal ? original : part, scope, errors);
        return isLocal ? original : part;
      });
      break;
    case 'ArrayCompr':
    case 'SetCompr':
    case 'ObjectCompr': {
      const inner = inspectBody(term.body, scope, errors);
      for (const item of [term.term, term.key, term.value]) inspectTerm(item, inner, errors);
      break;
    }
    default:
      if (term.kind === 'Call') checkCall(term, errors, inHole, literalCall);
      for (const child of children(term)) inspectTerm(child, scope, errors, inHole);
  }
}

function inspectModifiers(modifiers, scope, errors) {
  for (const { target, value } of modifiers) {
    inspectTerm(target, scope, errors);
    inspectTerm(value, scope, errors);
  }
}

function inspectLiteral(literal, scope, errors) {
  inspectModifiers(literal.with ?? [], scope, errors);
  inspectTerm(literal.term, scope, errors, false, true);
  for (const term of [literal.domain, literal.key, literal.value]) inspectTerm(term, scope, errors);
  if (literal.left) inspectBody(literal.left, scope, errors);
  if (literal.right) inspectBody(literal.right, scope, errors);
  if (literal.body) {
    const names = [literal.key, literal.value].flatMap((term) => term ? [...variables(term).keys()] : []);
    inspectBody(literal.body, {
      safe: new Set([...scope.safe, ...names]), eventual: new Set([...scope.eventual, ...names]),
    }, errors);
  }
}

function rememberTemplateVars(node, names, inTemplate = false) {
  if (node === null || typeof node !== 'object' || node.kind === 'Scalar') return;
  const nested = inTemplate || node.kind === 'Template';
  if (node.kind === 'Var' && nested) names.add(node.name);
  if (node.kind === 'Call') {
    for (const arg of node.args) rememberTemplateVars(arg, names, nested);
  } else {
    for (const child of Object.values(node)) rememberTemplateVars(child, names, nested);
  }
}

function inspectDeclarationOrder(body, errors) {
  const seen = new Set();
  for (const literal of body) {
    const { term } = literal;
    if (term?.target?.name === ASSIGN) {
      for (const [name, source] of variables(term.args[0])) {
        if (seen.has(name)) report(errors, CODES.compile, `var ${source} referenced above`);
      }
    }
    rememberTemplateVars(literal, seen);
  }
}

function inspectBody(body, inherited, errors) {
  const scope = { safe: bodyScope(body, inherited.safe), eventual: bodyScope(body, inherited.eventual, true) };
  if (stageOf('declarations') === undefined) inspectDeclarationOrder(body, errors);
  for (const literal of body) inspectLiteral(literal, scope, errors);
  return scope;
}

function defaultDependency(term) {
  if (term == null) return undefined;
  if (term.kind === 'Var') return 'var';
  if (term.kind === 'Ref' || term.kind === 'Call') return 'ref';
  if (term[CAPTURE]) {
    const [literal] = term.body;
    return defaultDependency(literal.term.args[1]) ?? (literal.with.length > 0 ? 'ref' : undefined);
  }
  for (const child of children(term)) {
    const dependency = defaultDependency(child);
    if (dependency !== undefined) return dependency;
  }
  return undefined;
}

function inspectRule(rule, errors) {
  for (let branch = rule; branch != null; branch = branch.else) {
    const dependency = branch.default ? defaultDependency(branch.value) : undefined;
    if (dependency !== undefined) {
      report(errors, CODES.parse, `illegal default rule (value cannot contain ${dependency})`);
      continue;
    }
    const args = branch.args ?? [];
    const names = new Set(ROOTS);
    for (const arg of args) for (const name of variables(arg).keys()) names.add(name);
    const scope = inspectBody(branch.body, { safe: names, eventual: names }, errors);
    for (const term of [...args, ...branch.ref.path, branch.key, branch.value]) inspectTerm(term, scope, errors);
  }
}

function relevant(node) {
  if (node === null || typeof node !== 'object') return false;
  if (node.kind === 'Template') return true;
  if (node.kind === 'Scalar') return false;
  if (node.kind === 'Call' && (node.target?.name ?? callName(node)) === TEMPLATE_BUILTIN) return true;
  return Object.values(node).some(relevant);
}

export function validateTemplates(program) {
  const errors = [];
  const files = program.modules.map((mod, index) => [`module-${index}.rego`, mod]);
  files.sort(([a], [b]) => compareStrings(a, b));
  for (const [, mod] of files) for (const rule of mod.rules) if (relevant(rule)) inspectRule(rule, errors);
  if (errors.length === 0 && relevant(program.query)) {
    inspectBody(program.query, { safe: ROOTS, eventual: ROOTS }, errors);
  }
  if (errors.length > 0) {
    const firstCode = [CODES.parse, CODES.compile, CODES.type, CODES.unsafeVar].find((code) =>
      errors.some((error) => error.code === code));
    throw compileErrors(errors.filter((error) => error.code === firstCode));
  }
}
