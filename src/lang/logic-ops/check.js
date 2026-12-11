import { CODES, regoError } from '../../core/errors.js';
import { ASSIGN } from '../../core/syntax.js';
import { extendedNot, fallbackComprehension, group, legacyTerm } from './parse.js';
import { checkLogicSafety, implicitNegation, isLogic } from './safety.js';
import { mergeLogicSetRules } from './set-rules.js';

function enablesNegation({ path }) {
  const [first, second] = path.path.map((part) => part.value);
  return (path.head.name === 'rego' && first === 'v2') ||
    (path.head.name === 'future' && first === 'keywords' && (second === undefined || second === 'not'));
}

function assignment(node) {
  return node.kind === 'Expr' && !node.negated && node.term.kind === 'Call' && node.term.fn.head.name === ASSIGN &&
    node.term.fn.path.length === 0;
}

function legacyNegation(node) {
  if (node[extendedNot] === 'value') return node;
  if (node[extendedNot] !== 'block' || node[legacyTerm] == null) {
    throw regoError(CODES.parse, 'explicit negation requires import rego.v2 or future.keywords.not');
  }
  return {
    kind: 'Expr', negated: true, with: node.with, text: node.text,
    term: node[legacyTerm],
  };
}

function checkGrouping(node, options) {
  if (node[group] === 'paren' && options.words.size === 0 && !node[extendedNot]) {
    throw regoError(CODES.parse, 'parenthesized logical group requires logical keywords');
  }
  if (node[group] === 'block' && node.left[0].term?.infix === '|' &&
      !node.left[0].text.startsWith('(')) {
    throw regoError(CODES.parse, 'ambiguous set comprehension in logical body');
  }
}

function checkOperand(node, key, body) {
  if (!node[group] && (key === 'left' || key === 'right') &&
      (node.kind === 'And' || node.kind === 'Or') && body.length === 1 && assignment(body[0])) {
    throw regoError(CODES.compile, `cannot assign vars inside implicit ${node.kind.toLowerCase()} operand`);
  }
}

function checkNegation(node, options) {
  if (node[extendedNot]) {
    if (!options.explicitNot) node = legacyNegation(node);
    else if (node[extendedNot] === 'value') throw regoError(CODES.parse, 'expected a non-empty body in braces');
  }
  if (node.kind !== 'Expr' || !node.negated || (!options.explicitNot && options.words.size === 0)) return node;
  const positive = { ...node, with: [], negated: false };
  return {
    kind: 'And', left: [positive], right: [], text: node.text, with: node.with, negated: true,
    [implicitNegation]: true,
  };
}

function check(node, options) {
  if (node === null || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map((item) => check(item, options));
  if (node.kind === 'Var' && options.words.has(node.name)) {
    throw regoError(CODES.parse, `unexpected logical keyword ${node.name}`);
  }
  node = checkNegation(node, options);
  checkGrouping(node, options);
  for (const [key, value] of Object.entries(node)) {
    if (key === 'fn' && node.kind === 'Call' && node.infix !== null) continue;
    if (value && typeof value === 'object' && (Array.isArray(value) || typeof value.kind === 'string')) {
      checkOperand(node, key, value);
      node[key] = check(value, options);
    }
  }
  return node;
}

export function checkLogic(program) {
  for (const module of program.modules) {
    const options = { explicitNot: module.imports.some(enablesNegation), words: new Set(module.logic) };
    for (const { alias } of module.imports) {
      if (options.words.has(alias)) throw regoError(CODES.parse, `unexpected ${alias} keyword: expected var`);
    }
    for (const rule of module.rules) check(rule, options);
  }
  program.query = check(program.query, { explicitNot: false, words: new Set() });
}

function lower(node) {
  if (node === null || typeof node !== 'object' || node.kind === 'Scalar') return false;
  let hasLogic = isLogic(node);
  if (hasLogic || node[fallbackComprehension]) node.kind = `Logic${node.kind}`;
  for (const child of Object.values(node)) {
    if (lower(child)) hasLogic = true;
  }
  return hasLogic;
}

export function lowerLogic({ modules, query, tree }) {
  checkLogicSafety(modules.filter((module) => module.logic.length > 0 || module.imports.some(enablesNegation)), tree);
  const logicRules = new Set();
  for (const module of modules) {
    for (const rule of module.rules) {
      if (lower(rule)) logicRules.add(rule);
    }
  }
  lower(query);
  if (logicRules.size > 0) mergeLogicSetRules(tree, logicRules);
}
