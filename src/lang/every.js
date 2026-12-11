import { evalBody, evalLiteral, evaluate } from '../core/eval.js';
import { CODES, RegoError, compileErrors } from '../core/errors.js';
import { num } from '../core/number.js';
import { defineHook, defineNode, defineStage, defineSyntax } from '../core/registry.js';
import { INFIX } from '../core/syntax.js';
import { isArray, isObject, isSet } from '../core/value.js';
import { scopeEvery } from './every/scope.js';

const MEMBERSHIP_POWER = INFIX.in.power + 1;
const HEADER = 'expected `x[, y] in xs { ... }` expression';

function tokenDescription(token) {
  if (token.type === 'keyword') return `${token.value} keyword`;
  if (token.type === 'ident') return 'identifier token';
  return `${token.text || token.type} token`;
}

function unexpected(p, detail) {
  p.fail(`unexpected ${tokenDescription(p.peek())}: ${detail}`);
}

function parseEvery(p, start) {
  let key = null;
  let value = p.parseTerm(MEMBERSHIP_POWER);
  if (p.at(',')) {
    if (p.peek(1).value === 'in') unexpected(p, HEADER);
    p.next();
    key = value;
    value = p.parseTerm(MEMBERSHIP_POWER);
  }
  if (!p.accept('in')) unexpected(p, HEADER);
  if (p.at('eof')) throw new RegoError([
    { code: CODES.parse, message: 'unexpected eof token' },
    { code: CODES.parse, message: `unexpected eof token: ${HEADER}` },
  ]);
  const domain = p.parseTerm(MEMBERSHIP_POWER);
  if (p.at('in')) {
    while (p.accept('in')) p.parseTerm(MEMBERSHIP_POWER);
    unexpected(p, 'expected value to be a variable');
  }
  if (key !== null && !isBinder(key)) unexpected(p, 'expected key to be a variable');
  if (!isBinder(value)) unexpected(p, 'expected value to be a variable');
  if (!p.accept('{')) unexpected(p, 'missing body');
  const body = parseEveryBody(p);
  return { kind: 'Every', key, value, domain, body, text: p.text(start), negated: false, with: [] };
}

function parseEveryBody(p) {
  if (p.at('}')) p.fail('found empty body');
  const body = [];
  for (;;) {
    if (p.at('eof')) p.fail('unexpected eof token');
    body.push(p.parseLiteral());
    if (p.accept('}')) return body;
    if (p.accept(';')) {
      if (p.at('}')) p.fail('unexpected } token');
    } else if (!p.peek().nl) {
      unexpected(p, 'expected \\n or ; or }');
    }
  }
}

function isBinder(term) {
  return term.kind === 'Var' && term.name !== 'input' && term.name !== 'data';
}

function rejectEveryTerm(p) {
  const previous = p.peek(-2);
  if (previous?.type === 'keyword' && previous.value === 'not') {
    p.fail("unexpected every keyword: illegal negation of 'every'");
  }
  p.fail('unexpected every keyword');
}

function hasSolution(iterator) {
  for (const solution of iterator) return solution !== undefined;
  return false;
}

function* entries(collection) {
  if (isArray(collection)) {
    for (let i = 0; i < collection.length; i++) yield [num(i), collection[i]];
  } else if (isObject(collection)) {
    yield* collection.entries();
  } else {
    for (const value of collection.values()) yield [value, value];
  }
}

function* evalEvery(literal, env) {
  const { key, value, domain, body } = literal;
  for (const [collection, outer] of evaluate(domain, env)) {
    if (isArray(collection) || isObject(collection) || isSet(collection)) {
      if (allEntriesHold(entries(collection), outer, key, value, body)) yield outer;
    }
  }
}

function allEntriesHold(pairs, outer, key, value, body) {
  for (const [k, v] of pairs) {
    const pairEnv = key === null ? outer : outer.bind(key.name, k);
    if (!hasSolution(evalBody(body, pairEnv.bind(value.name, v)))) return false;
  }
  return true;
}

function prepareNegation(literal, notBody) {
  if (!literal.negated || literal.kind !== 'Expr') return literal;
  return {
    kind: 'EveryNegation',
    negated: false,
    with: literal.with,
    positive: { ...literal, negated: false, with: [] },
    notBody,
  };
}

function* evalNegation({ positive, notBody }, env) {
  if (!notBody && !negatedOperandsDefined(positive.term, env)) return;
  if (!hasSolution(evalLiteral(positive, env))) yield env;
}

function negatedOperandsDefined(term, env) {
  if (term.kind === 'Call') return term.args.every((arg) => embeddedRefsDefined(arg, env));
  if (term.kind === 'Ref') return term.path.every((part) => embeddedRefsDefined(part, env));
  return embeddedRefsDefined(term, env);
}

function embeddedRefsDefined(term, env) {
  if (term.kind === 'Ref') return hasSolution(evaluate(term, env));
  if (term.kind === 'Call') return hasSolution(evaluate(term, env));
  if (term.kind === 'ArrayTerm' || term.kind === 'SetTerm') {
    return term.items.every((item) => embeddedRefsDefined(item, env));
  }
  if (term.kind === 'ObjectTerm') {
    return term.entries.every((entry) => entry.every((item) => embeddedRefsDefined(item, env)));
  }
  return true;
}

function checkEvery(program) {
  const errors = scopeEvery(program);
  if (errors.length !== 0) throw compileErrors(errors.map((message) => ({ code: CODES.compile, message })));
}

function lowerEvery(node) {
  // Keep the parsed kind for compiler checks, then use the leaf's registered evaluator.
  if (node.kind !== 'Every') return;
  node.kind = 'EveryBody';
  node.body = node.body.map((literal) => prepareNegation(literal, node.notBody));
}

defineSyntax('literal', 'every', parseEvery);
defineSyntax('term', 'every', rejectEveryTerm);
defineNode('Every', evalEvery);
defineNode('EveryBody', evalEvery);
defineNode('EveryNegation', evalNegation);
defineStage('every-scopes', checkEvery);
defineHook('lower-every', lowerEvery);
