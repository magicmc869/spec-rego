import { catalogueEntry } from '../../core/catalogue.js';
import { KEYWORDS } from '../../core/syntax.js';
import { textOf } from '../../core/text.js';
import { compare } from '../../core/value.js';
import { groundValue } from './ground.js';

export function childAt(node, key) {
  // The type checker compares keys by value, including numbers with different spellings.
  for (const child of node.children.values()) {
    if (compare(child.key, key) === 0) return child;
  }
  return undefined;
}

export function ruleSetAt(tree, path) {
  let node = tree;
  for (const key of path) {
    node = childAt(node, key);
    if (!node) return undefined;
  }
  return node.rules;
}

export function callName(call) {
  if (call.target?.kind === 'builtin') return call.target.name;
  if (call.target?.kind === 'function') {
    return 'data' + call.target.path.map((key) => pathSuffix(key, () => textOf(key))).join('');
  }
  return termText(call.fn);
}

export function functionArity(call, tree) {
  const target = call.target;
  if (target?.kind === 'builtin') return catalogueEntry(target.name)?.arity;
  if (target?.kind === 'function') {
    const rules = ruleSetAt(tree, target.path);
    return (rules?.rules[0] ?? rules?.default)?.args?.length;
  }
  return undefined;
}

export function checkCallShape(call, nested, tree, inRule) {
  const arity = functionArity(call, tree);
  const name = callName(call);
  if (arity === undefined) return `undefined function ${name}`;
  if (call.args.length === arity || (!nested && call.args.length === arity + 1)) return undefined;
  if (inRule && call.target?.kind === 'function') {
    const count = call.args.length;
    return `function ${name} has arity ${arity}, got ${count} argument${count === 1 ? '' : 's'}`;
  }
  return `${name}: arity mismatch`;
}

function walkTerm(term, visit, nested = true) {
  if (!term) return;
  switch (term.kind) {
    case 'Call':
      term.args.forEach((arg) => walkTerm(arg, visit));
      break;
    case 'Ref':
      walkTerm(term.head, visit);
      term.path.forEach((part) => walkTerm(part, visit));
      break;
    case 'ArrayTerm':
    case 'SetTerm':
      term.items.forEach((item) => walkTerm(item, visit));
      break;
    case 'ObjectTerm':
      term.entries.flat().forEach((item) => walkTerm(item, visit));
      break;
    case 'ArrayCompr':
    case 'SetCompr':
    case 'ObjectCompr':
      walkTerm(term.term, visit);
      walkTerm(term.key, visit);
      walkTerm(term.value, visit);
      walkTerms(term.body, visit);
      break;
    case 'Template':
      term.parts.filter((part) => typeof part !== 'string').forEach((part) => walkTerm(part, visit));
      break;
  }
  visit(term, nested);
}

export function walkTerms(body, visit) {
  for (const literal of body) {
    for (const { value } of literal.with ?? []) walkTerm(value, visit);
    switch (literal.kind) {
      case 'Expr':
        walkTerm(literal.term, visit, false);
        break;
      case 'SomeIn':
      case 'Every':
        walkTerm(literal.domain, visit);
        walkTerm(literal.key, visit);
        walkTerm(literal.value, visit);
        if (literal.body) walkTerms(literal.body, visit);
        break;
      case 'And':
      case 'Or':
        walkTerms(literal.left, visit);
        walkTerms(literal.right, visit);
        break;
    }
  }
}

export function walkRule(rule, visit) {
  for (let part = rule; part; part = part.else) {
    part.args?.forEach((arg) => walkTerm(arg, visit));
    part.ref.path.forEach((key) => walkTerm(key, visit));
    walkTerm(part.key, visit);
    walkTerm(part.value, visit);
    walkTerms(part.body, visit);
  }
}

const IDENTIFIER = /^[a-zA-Z_][a-zA-Z_0-9]*$/;

export function pathSuffix(value, render) {
  if (typeof value !== 'string') return `[${render()}]`;
  if (IDENTIFIER.test(value) && !KEYWORDS.includes(value)) return `.${value}`;
  const escaped = /[\u0000-\u001f\u007f-\u009f\\]/.test(value) ? textOf(value) : `"${value}"`;
  return `[${escaped}]`;
}

function refText(ref) {
  const suffix = ref.path.map((part) => pathSuffix(groundValue(part), () => termText(part)));
  return termText(ref.head) + suffix.join('');
}

function termOrder(a, b) {
  const av = groundValue(a);
  const bv = groundValue(b);
  if (av !== undefined && bv !== undefined) return compare(av, bv);
  if (av !== undefined || bv !== undefined) return av !== undefined ? -1 : 1;
  const left = termText(a);
  const right = termText(b);
  return left < right ? -1 : Number(left !== right);
}

export function termText(term) {
  switch (term.kind) {
    case 'Var':
      return term.sourceName ?? (term.name.startsWith('_$') ? '_' : term.name);
    case 'Ref':
      return refText(term);
    case 'Scalar':
      return textOf(term.value);
    case 'Call':
      return `${callName(term)}(${term.args.map(termText).join(', ')})`;
    case 'ArrayTerm':
      return `[${term.items.map(termText).join(', ')}]`;
    case 'SetTerm':
      return term.items.length ? `{${[...term.items].sort(termOrder).map(termText).join(', ')}}` : 'set()';
    case 'ObjectTerm': {
      const entries = [...term.entries].sort(([a], [b]) => termOrder(a, b));
      return `{${entries.map(([key, value]) => `${termText(key)}: ${termText(value)}`).join(', ')}}`;
    }
    default:
      return term.text;
  }
}
