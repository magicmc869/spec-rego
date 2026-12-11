import { writtenKey } from '../../compiler/modules.js';
import { first } from '../../core/eval.js';
import { equal } from '../../core/value.js';
import { baseStep, valueStep } from '../../eval/eval/lookup.js';

const unknown = Symbol('unindexed reference');

function baseValue(path, { data, program }) {
  let tree = program.tree;
  for (const key of path) {
    if (tree?.rules || typeof key !== 'string') return unknown;
    tree = tree?.children.get(writtenKey(key));
    if (data !== undefined) data = baseStep(data, key);
  }
  return tree === undefined ? data : unknown;
}

function scalarValue(term, constants) {
  if (term.kind === 'Scalar') return term.value;
  if (term.kind === 'Var' && constants.has(term.name)) return constants.get(term.name);
  return unknown;
}

function groundValue(term, ctx, constants) {
  if (term.kind !== 'Ref' || term.head.kind !== 'Var') return unknown;
  const path = term.path.map((seg) => scalarValue(seg, constants));
  if (path.includes(unknown)) return unknown;
  if (term.head.name === 'data') return baseValue(path, ctx);
  if (term.head.name !== 'input') return unknown;
  return path.reduce(valueStep, ctx.input);
}

function comparisonValue(term, env, constants) {
  if (term.kind === 'ArrayTerm' && term.items.every((item) => item.kind === 'Scalar')) return first(term, env)[0];
  return scalarValue(term, constants);
}

function compareRef(ref, term, env, constants) {
  const actual = groundValue(ref, env.ctx, constants);
  const expected = comparisonValue(term, env, constants);
  return actual !== unknown && expected !== unknown && (actual === undefined || !equal(actual, expected));
}

function excludesRule(literal, env, constants) {
  if (literal.kind !== 'Expr' || literal.negated || literal.with.length > 0) return false;
  const { term } = literal;
  if (term.kind === 'Ref') return groundValue(term, env.ctx, constants) === undefined;
  if (term.kind !== 'Call' || term.target?.kind !== 'builtin' || term.args.length !== 2) return false;
  const [left, right] = term.args;
  if (term.target.name === 'assign' && left.kind === 'Var' && right.kind === 'Scalar') {
    constants.set(left.name, right.value);
  }
  return ['eq', 'equal'].includes(term.target.name) &&
    (compareRef(left, right, env, constants) || compareRef(right, left, env, constants));
}

const sideEffect = new Set(['print', 'internal.print', 'internal.test_case']);

function hasSideEffects(lit) {
  if (lit.kind === 'And' || lit.kind === 'Or') return [...lit.left, ...lit.right].some(hasSideEffects);
  if (lit.kind === 'Every') return lit.body.some(hasSideEffects);
  return sideEffect.has(lit.term?.target?.name);
}

export function candidateRules(rules, env) {
  return rules.filter((rule) => {
    if (rule.else !== null || rule.body.some(hasSideEffects)) return true;
    const constants = new Map();
    return !rule.body.some((lit) => excludesRule(lit, env, constants));
  });
}
