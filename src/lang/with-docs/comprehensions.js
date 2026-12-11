import { CODES, regoError } from '../../core/errors.js';
import { evalBody, evaluate } from '../../core/eval.js';
import { extendNode, extendSyntax, syntaxOf } from '../../core/registry.js';
import { INFIX } from '../../core/syntax.js';
import { arrayOf, equal, keyOf, objectOf, setOf } from '../../core/value.js';

const pipesByParser = new WeakMap();
const OPEN = new Set(['[', '{', '(']);
const CLOSE = new Set([']', '}', ')']);

function hasBodyPipe(parser, open) {
  if (!pipesByParser.has(parser)) {
    const withPipe = new Set();
    const stack = [];
    for (const token of parser.tokens) {
      if (token.type !== 'punct') continue;
      if (OPEN.has(token.value)) stack.push(token);
      else if (CLOSE.has(token.value)) stack.pop();
      else if (token.value === '|') withPipe.add(stack.at(-1));
    }
    pipesByParser.set(parser, withPipe);
  }
  return pipesByParser.get(parser).has(open);
}

// Let the credited collection parser handle ordinary terms. Its fallback
// consumes a comprehension's pipe as an infix operator before checking for
// the body, so try a head ending at the pipe when the collection leaf is a stub.
function parseComprehension(parser, open) {
  const headPower = INFIX['|'].power + 1;
  const head = parser.parseTerm(headPower);
  const object = open.value === '{' && parser.accept(':');
  const value = object ? parser.parseTerm(headPower) : head;
  if (!parser.accept('|')) return undefined;

  const type = open.value === '[' ? 'array' : object ? 'object' : 'set';
  const close = type === 'array' ? ']' : '}';
  const term = object ? [head, value] : head;
  const parse = syntaxOf('comprehension', type);
  const start = parser.mark();
  try {
    return parse(parser, term, open);
  } catch (error) {
    if (error?.code !== CODES.notImplemented) throw error;
    parser.reset(start);
  }
  const body = parser.parseBody(close);
  const kind = type === 'array' ? 'ArrayCompr' : object ? 'ObjectCompr' : 'SetCompr';
  const node = { kind, text: parser.text(open), body, withDocsFallback: true };
  return object ? { ...node, key: head, value } : { ...node, term };
}

function collectionFallback(parse) {
  return (parser, open) => {
    const start = parser.mark();
    try {
      return parse(parser, open);
    } catch (error) {
      if (error?.code !== CODES.notImplemented || !hasBodyPipe(parser, open)) throw error;
      parser.reset(start);
      const term = parseComprehension(parser, open);
      if (term !== undefined) return term;
      throw error;
    }
  };
}

extendSyntax('term', '[', collectionFallback);
extendSyntax('term', '{', collectionFallback);

function* comprehensionValues({ term, body }, env) {
  for (const bound of evalBody(body, env)) {
    for (const [value] of evaluate(term, bound)) yield value;
  }
}

function* objectComprehension({ key, value, body }, env) {
  const entries = new Map();
  for (const bound of evalBody(body, env)) {
    for (const [k, keyed] of evaluate(key, bound)) {
      for (const [v] of evaluate(value, keyed)) {
        const id = keyOf(k);
        const existing = entries.get(id);
        if (existing !== undefined && !equal(existing[1], v)) {
          throw regoError(CODES.evalConflict, 'object keys must be unique');
        }
        if (existing === undefined) entries.set(id, [k, v]);
      }
    }
  }
  yield [objectOf(entries.values()), env];
}

function comprehensionFallback(run) {
  return (evaluateNode) => function* evaluateComprehension(node, env) {
    try {
      yield* evaluateNode(node, env);
    } catch (error) {
      if (error?.code !== CODES.notImplemented || !node.withDocsFallback) throw error;
      yield* run(node, env);
    }
  };
}

extendNode('ArrayCompr', comprehensionFallback(function* (node, env) {
  yield [arrayOf(comprehensionValues(node, env)), env];
}));
extendNode('SetCompr', comprehensionFallback(function* (node, env) {
  yield [setOf(comprehensionValues(node, env)), env];
}));
extendNode('ObjectCompr', comprehensionFallback(objectComprehension));
