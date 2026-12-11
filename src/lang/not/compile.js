import { collectBodyLocals, dottedNameOf } from '../../compiler/modules/resolve.js';
import { nodeAt, patternVars } from '../../compiler/modules/safety.js';
import { catalogueEntry } from '../../core/catalogue.js';
import { CODES, regoError } from '../../core/errors.js';
import { ASSIGN, ROOT_DOCUMENTS, UNIFY } from '../../core/syntax.js';

function visitSyntax(node, rewrite) {
  if (node === null || typeof node !== 'object' || node.kind === 'Scalar') return node;
  for (const [key, child] of Object.entries(node)) {
    const result = visitSyntax(child, rewrite);
    if (result !== child) node[key] = result;
  }
  return rewrite(node);
}

function* terms(term) {
  yield term;
  if (term.kind === 'Call') {
    for (const arg of term.args) yield* terms(arg);
  } else if (term.kind === 'Ref') {
    yield* terms(term.head);
    for (const seg of term.path) yield* terms(seg);
  } else if (term.items) {
    for (const item of term.items) yield* terms(item);
  } else if (term.entries) {
    for (const pair of term.entries) for (const item of pair) yield* terms(item);
  } else if (term.parts) {
    for (const part of term.parts) if (typeof part !== 'string') yield* terms(part);
  }
}

function varsOf(term) {
  return [...terms(term)].filter((item) => item.kind === 'Var').map((item) => item.name);
}

function validateNegation(literal) {
  if (literal.kind !== 'Expr' || !literal.negated) return literal;
  const { term } = literal;
  if (term.kind === 'Call' && dottedNameOf(term.fn) === ASSIGN) {
    throw regoError(CODES.compile, 'cannot assign vars inside negated expression');
  }
  if (varsOf(term).some((name) => name.startsWith('_$'))) {
    throw regoError(CODES.unsafeVar, 'var _ is unsafe');
  }
  return literal;
}

function callArity(term, name, tree) {
  if (tree === null || term.target?.kind !== 'function') return catalogueEntry(name)?.arity;
  const ruleSet = nodeAt(tree, term.target.path)?.rules;
  return (ruleSet?.rules[0] ?? ruleSet?.default)?.args?.length;
}

function callOutputs(term, known, produced, tree) {
  const name = term.target?.name ?? dottedNameOf(term.fn);
  const [left, right] = term.args;
  const isKnown = (arg) => arg && varsOf(arg).every((v) => known.has(v));
  if (name === UNIFY || name === ASSIGN) {
    if (isKnown(right)) patternVars(left, produced);
    if (name === UNIFY && isKnown(left)) patternVars(right, produced);
    return;
  }
  const arity = callArity(term, name, tree);
  if (arity === term.args.length - 1 && term.args.slice(0, arity).every(isKnown)) {
    patternVars(term.args[arity], produced);
  }
}

function inputsOf(literal) {
  const inputs = literal.with.map((modifier) => modifier.value);
  if (literal.kind === 'Expr') inputs.push(literal.term);
  if (literal.kind === 'SomeIn') inputs.push(literal.domain);
  return inputs;
}

function lexicalVars(literal) {
  const names = inputsOf(literal).flatMap(varsOf);
  for (const side of [literal.left, literal.right]) {
    if (side) for (const child of side) names.push(...lexicalVars(child));
  }
  return names;
}

function bindingsOf(literal, known, tree) {
  const available = new Set(known);
  const inputs = inputsOf(literal);
  if (!literal.negated) {
    for (const input of inputs) {
      for (const term of terms(input)) {
        if (term.kind !== 'Ref' || !varsOf(term.head).every((v) => available.has(v))) continue;
        for (const segment of term.path) if (segment.kind === 'Var') available.add(segment.name);
      }
    }
    const produced = [];
    if (literal.term?.kind === 'Call') callOutputs(literal.term, available, produced, tree);
    if (literal.kind === 'SomeIn' && varsOf(literal.domain).every((v) => available.has(v))) {
      patternVars(literal.key, produced);
      patternVars(literal.value, produced);
    }
    for (const v of produced) available.add(v);
  }
  return inputs.every((term) => varsOf(term).every((v) => available.has(v))) ? available : null;
}

function sharedGroupNames(literal, shared) {
  const local = new Set();
  collectBodyLocals([...literal.left, ...literal.right], local);
  return lexicalVars(literal).filter((name) => shared.has(name) && !local.has(name));
}

function sharedBodyNames(body) {
  const locals = new Set();
  collectBodyLocals(body, locals);
  const names = body.filter((lit) => !lit.negated).flatMap(lexicalVars);
  return new Set(names.filter((name) => !locals.has(name)));
}

function logicInputs(literal) {
  if (!literal.inNegationGroup) return lexicalVars(literal);
  if (literal.right.length === 0) return [];
  return [...literal.left, ...literal.right].flatMap(logicInputs);
}

function checkLaterDeclarations(body) {
  const referenced = new Set();
  for (const literal of body) {
    if (literal.kind === 'Expr' && literal.negated) {
      for (const name of varsOf(literal.term)) referenced.add(name);
      continue;
    }
    const declared = [];
    const term = literal.term;
    if (term?.kind === 'Call' && dottedNameOf(term.fn) === ASSIGN) patternVars(term.args[0], declared);
    if (literal.kind === 'SomeIn') {
      patternVars(literal.key, declared);
      patternVars(literal.value, declared);
    }
    const conflict = declared.find((name) => referenced.has(name) && !ROOT_DOCUMENTS.includes(name));
    if (conflict !== undefined) throw regoError(CODES.compile, `var ${conflict} referenced above`);
  }
}

function place(literal, known, shared, tree) {
  if (literal.negated && literal.inNegationGroup &&
      sharedGroupNames(literal, shared).some((name) => !known.has(name))) return null;
  const available = bindingsOf(literal, known, tree);
  if (available === null) return null;
  if (tree === null || !literal.inNegationGroup) return { literal, known: available };
  if (logicInputs(literal).some((name) => !available.has(name))) return null;

  const left = arrange(literal.left, available, tree);
  if (left.pending.length > 0) return null;
  const right = arrange(literal.right, available, tree);
  if (right.pending.length > 0) return null;
  return { literal: { ...literal, left: left.ordered, right: right.ordered }, known: available };
}

function arrange(body, initial, tree) {
  const shared = sharedBodyNames(body);
  let known = initial;
  let pending = body;
  const ordered = [];
  while (pending.length > 0) {
    const deferred = [];
    for (const literal of pending) {
      const placement = place(literal, known, shared, tree);
      if (placement === null) deferred.push(literal);
      else {
        known = placement.known;
        ordered.push(placement.literal);
      }
    }
    if (deferred.length === pending.length) break;
    pending = deferred;
  }
  return { ordered, pending, known };
}

// Give the credited compiler a prefix that binds the negated operand's inputs.
function schedule(body, initial) {
  if (!body.some((lit) => lit.negated && lexicalVars(lit).length > 0)) return body;
  checkLaterDeclarations(body);
  const { ordered, pending } = arrange(body, new Set([...ROOT_DOCUMENTS, ...initial]), null);
  return pending.length === 0 ? ordered : body;
}

function packageNames(modules) {
  const pathOf = (mod) => JSON.stringify(mod.package.path.map((segment) => segment.value));
  const names = new Map();
  for (const mod of modules) {
    const path = pathOf(mod);
    if (!names.has(path)) names.set(path, []);
    for (const rule of mod.rules) names.get(path).push(rule.ref.head.name);
  }
  return (mod) => names.get(pathOf(mod));
}

function rewriteBodies(program, namesFor, rewrite) {
  program.query = rewrite(program.query, []);
  for (const mod of program.modules) {
    const names = [...namesFor(mod)];
    for (const imp of mod.imports) names.push(imp.alias ?? imp.path.path.at(-1)?.value);
    for (const root of mod.rules) {
      for (let rule = root; rule != null; rule = rule.else) {
        const known = [...names];
        for (const arg of rule.args ?? []) patternVars(arg, known);
        rule.body = rewrite(rule.body, known);
      }
    }
  }
}

export function prepareNegation(program) {
  visitSyntax(program.modules, validateNegation);
  visitSyntax(program.query, validateNegation);
  rewriteBodies(program, packageNames(program.modules), schedule);
}

// Compound operands use the resolved call targets to order their local bindings.
function scheduleGroups(body, initial, tree) {
  if (!body.some((literal) => literal.inNegationGroup)) return body;
  const { ordered, pending, known } = arrange(body, new Set([...ROOT_DOCUMENTS, ...initial]), tree);
  if (pending.length === 0) return ordered;
  const blocked = pending.find((literal) => literal.inNegationGroup);
  if (blocked === undefined) return body;
  const left = arrange(blocked.left, known, tree);
  const right = arrange(blocked.right, known, tree);
  const missing = [...logicInputs(blocked), ...left.pending.flatMap(lexicalVars), ...right.pending.flatMap(lexicalVars)]
    .find((name) => !known.has(name));
  if (missing !== undefined) {
    throw regoError(CODES.unsafeVar, `var ${missing.startsWith('_$') ? '_' : missing} is unsafe`);
  }
  return body;
}

function lowerLiteral(node) {
  const kind = node.kind === 'Or' && node.inNegationGroup ? 'NegationOr' : node.kind;
  if (!node.negated) return node.kind === kind ? node : { ...node, kind };
  const { text, with: modifiers } = node;
  const operand = { ...node, kind, negated: false, with: [] };
  return { kind: 'Not', text, with: modifiers, negated: false, operand };
}

export function lowerNegation(program) {
  rewriteBodies(program, () => [], (body, known) => scheduleGroups(body, known, program.tree));
  visitSyntax(program.modules, lowerLiteral);
  visitSyntax(program.query, lowerLiteral);
}
