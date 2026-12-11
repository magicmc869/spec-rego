import { CODES } from '../../core/errors.js';
import { syntaxOf } from '../../core/registry.js';
import { TERM_POWER } from '../../core/syntax.js';
import { objectEntries, setItems } from './order.js';

const CLOSE = { array: ']', set: '}', object: '}' };

function comprehension(p, type, first, open) {
  const mark = p.mark();
  p.expect('|');
  // A comma in the body can turn the pipe into a binary operator in a list.
  // Check with the parser so nested commas and membership stay in the body.
  try {
    p.parseBody(CLOSE[type]);
  } catch (error) {
    if (error.code === CODES.parse && (type === 'object' || p.at(','))) return undefined;
    if (error.code !== CODES.notImplemented) throw error;
  } finally {
    p.reset(mark);
  }
  return syntaxOf('comprehension', type)(p, first, open);
}

function readList(p, close, first, readItem) {
  const items = [first];
  while (p.accept(',') && !p.at(close)) items.push(readItem(p));
  p.expect(close);
  return items;
}

function readPair(p) {
  const key = p.parseTerm();
  p.expect(':');
  return [key, p.parseTerm()];
}

function parseObject(p, key, open, potentialComprehension) {
  p.expect(':');
  const start = p.mark();
  let value = p.parseTerm(TERM_POWER);
  if (potentialComprehension && p.at('|')) {
    const parsed = comprehension(p, 'object', [key, value], open);
    if (parsed !== undefined) return parsed;
  }
  if (!p.at(',') && !p.at('}')) {
    p.reset(start);
    value = p.parseTerm();
  }
  const entries = readList(p, '}', [key, value], readPair);
  return { kind: 'ObjectTerm', entries: objectEntries(entries), text: p.text(open) };
}

function parseCollection(p, open, type) {
  const close = CLOSE[type];
  if (p.accept(close)) {
    return type === 'array'
      ? { kind: 'ArrayTerm', items: [], text: p.text(open) }
      : { kind: 'ObjectTerm', entries: [], text: p.text(open) };
  }

  // OPA accepts one leading comma, which also disambiguates a first-item union.
  const potentialComprehension = p.accept(',') === null;
  const start = p.mark();
  let first = p.parseTerm(TERM_POWER);
  if (type === 'set' && p.at(':')) return parseObject(p, first, open, potentialComprehension);
  if (potentialComprehension && p.at('|')) {
    const parsed = comprehension(p, type, first, open);
    if (parsed !== undefined) return parsed;
  }
  if (!p.at(',') && !p.at(close)) {
    p.reset(start);
    first = p.parseTerm();
    if (type === 'set' && p.at(':')) return parseObject(p, first, open, potentialComprehension);
  }
  const items = readList(p, close, first, (parser) => parser.parseTerm());
  return type === 'array'
    ? { kind: 'ArrayTerm', items, text: p.text(open) }
    : { kind: 'SetTerm', items: setItems(items), text: p.text(open) };
}

export function parseArray(p, open) {
  // The parser has consumed the opening token before calling term syntax.
  return parseCollection(p, open, 'array');
}

export function parseBrace(p, open) {
  return parseCollection(p, open, 'set');
}

export function parseEmptySet(p, open) {
  p.expect('(');
  p.expect(')');
  return { kind: 'SetTerm', items: [], text: p.text(open) };
}
