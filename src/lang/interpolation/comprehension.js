import { collectBoundNames } from '../../compiler/modules/resolve.js';
import { CODES, regoError } from '../../core/errors.js';
import { evalBody, evaluate } from '../../core/eval.js';
import { arrayOf, equal, keyOf, objectOf, setOf } from '../../core/value.js';
import { parseQuery } from '../../parser/parser.js';

export const FALLBACK_COMPREHENSION = Symbol('interpolation comprehension');

let holeDepth = 0;

export function parseHole(source) {
  // parseQuery and its syntax callbacks are synchronous, including for nested templates.
  holeDepth++;
  try {
    return parseQuery(source);
  } finally {
    holeDepth--;
  }
}

function renameLocals(node, locals) {
  if (node === null || typeof node !== 'object' || node.kind === 'Scalar') return;
  if (node.kind === 'Var') {
    const name = locals.get(node.name);
    if (name !== undefined) {
      node.sourceName = node.text;
      node.name = name;
    }
    return;
  }
  if (node.kind === 'Call') {
    renameLocals(node.args, locals);
    return;
  }
  for (const child of Object.values(node)) renameLocals(child, locals);
}

function scopeComprehension(body, outputs, start) {
  const locals = new Map();
  const declare = (patterns) => {
    const names = new Set();
    for (const pattern of patterns) collectBoundNames(pattern, names);
    for (const name of names) {
      if (name === 'data' || name === 'input' || name.startsWith('_$')) continue;
      if (locals.has(name)) throw regoError(CODES.compile, `var ${name} assigned above`);
      locals.set(name, `_$comprehension${start}_${name}`);
    }
  };
  for (const literal of body) {
    const { kind, term } = literal;
    renameLocals(literal.with, locals);
    if (kind === 'Expr' && !literal.negated && term.infix === ':=') {
      renameLocals(term.args[1], locals);
      declare([term.args[0]]);
      renameLocals(term.args[0], locals);
    } else if (kind === 'SomeIn') {
      renameLocals(literal.domain, locals);
      const patterns = [literal.key, literal.value];
      declare(patterns);
      renameLocals(patterns, locals);
    } else {
      if (kind === 'Some') declare(literal.vars);
      renameLocals(literal, locals);
    }
  }
  renameLocals(outputs, locals);
}

export function comprehensionParser(type) {
  return (p, head, open) => {
    if (holeDepth === 0 && !p.tokens.some((token) => token.type === 'template')) return undefined;
    p.accept('|');
    const body = p.parseBody(type === 'ArrayCompr' ? ']' : '}');
    if (body.length === 0) p.fail('expected comprehension body');
    const outputs = type === 'ObjectCompr' ? { key: head[0], value: head[1] } : { term: head };
    scopeComprehension(body, outputs, open.start);
    return { kind: type, text: p.text(open), body, ...outputs, [FALLBACK_COMPREHENSION]: type };
  };
}

function* entries(term, env) {
  for (const bound of evalBody(term.body, env)) {
    for (const [key, keyed] of evaluate(term.key, bound)) {
      for (const [value] of evaluate(term.value, keyed)) yield [key, value];
    }
  }
}

function objectComprehension(term, env) {
  const pairs = new Map();
  for (const [key, value] of entries(term, env)) {
    const id = keyOf(key);
    const old = pairs.get(id);
    if (old === undefined) pairs.set(id, [key, value]);
    else if (!equal(old[1], value)) throw regoError(CODES.evalConflict, 'object keys must be unique');
  }
  return objectOf(pairs.values());
}

export function* evaluateComprehension(term, env) {
  const type = term[FALLBACK_COMPREHENSION];
  if (type === 'ObjectCompr') {
    yield [objectComprehension(term, env), env];
    return;
  }
  const values = [];
  for (const bound of evalBody(term.body, env)) {
    for (const [value] of evaluate(term.term, bound)) values.push(value);
  }
  yield [type === 'ArrayCompr' ? arrayOf(values) : setOf(values), env];
}
