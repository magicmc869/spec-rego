import { CODES } from '../../core/errors.js';
import { parsePlainLiteral } from '../../core/registry.js';
import { INFIX, tokenKey } from '../../core/syntax.js';

export const group = Symbol('logic group');
export const extendedNot = Symbol('extended negation');
export const legacyTerm = Symbol('term for legacy negation');
export const fallbackComprehension = Symbol('comprehension parsed by logic extension');
const chain = Symbol('logic chain');
const operandStarts = new WeakSet();
const negationStarts = new WeakSet();

function logicalWord(token) {
  return token.type === 'ident' && (token.value === 'and' || token.value === 'or');
}

function makeNode(kind, left, right, text) {
  return { kind, left, right, text, with: [], negated: false };
}

function wrap(body, text, explicit) {
  return { ...makeNode('And', body, [], text), [group]: explicit ? 'block' : 'paren' };
}

function attempt(p, parse) {
  const mark = p.mark();
  try {
    const node = parse();
    if (node !== null) return node;
  } catch (error) {
    if (error.code !== CODES.parse) throw error;
  }
  p.reset(mark);
  return null;
}

export function parseBlock(p, start) {
  const operand = operandStarts.has(start);
  const negated = negationStarts.has(start);
  if (!negated && p.logic.size === 0) return parsePlainLiteral(p, '{');
  const begin = p.mark();
  const body = attempt(p, () => {
    const parsed = p.parseBody('}');
    if (parsed.length === 0) return null;
    if (negated && (p.at('[') || p.at('.') || p.at('=') || p.at(':=') ||
        Object.hasOwn(INFIX, tokenKey(p.peek())))) return null;
    return operand || negated || logicalWord(p.peek()) ? parsed : null;
  });
  if (body !== null) {
    const node = wrap(body, p.text(start), true);
    if (negated) {
      const end = p.mark();
      const next = p.peek();
      p.reset({ ...begin, pos: begin.pos - 1 });
      node[legacyTerm] = attempt(p, () => {
        const term = p.parseTerm();
        return p.peek() === next ? term : null;
      });
      p.reset(end);
    }
    return node;
  }
  if (operand) p.fail('expected a non-empty body in braces');
  const literal = parsePlainLiteral(p, '{');
  if (!negated) {
    if (literal[chain]) p.fail('a logical operand that begins with braces must contain a body');
    return literal;
  }
  return mapFirstOperand(literal, (node) => node.term?.kind === 'Ref'
    ? node : { ...node, [extendedNot]: 'value' });
}

export function parseGroup(p, start) {
  if (p.logic.size === 0 && !negationStarts.has(start)) return parsePlainLiteral(p, '(');
  const grouped = attempt(p, () => {
    const inner = p.parseLiteral();
    if (!p.accept(')') || inner[group] === 'block') return null;
    if (inner[chain] || inner[group] || inner.negated) return inner;
    if (inner.with.length > 0 &&
        (operandStarts.has(start) || negationStarts.has(start) || logicalWord(p.peek()))) return inner;
    return null;
  });
  return grouped === null ? parsePlainLiteral(p, '(') : wrap([grouped], p.text(start), false);
}

function combine(kind, left, right, text) {
  const result = makeNode(kind, [left], [right], text);
  result[chain] = true;
  return result;
}

function join(kind, left, right, text) {
  // parseLiteral reads the suffix recursively. Insert before any operator of equal or lower precedence.
  if (right[chain] && (kind === 'And' || right.kind === 'Or')) {
    const [first] = right.left;
    return { ...right, left: [join(kind, left, first, text)], text };
  }
  return combine(kind, left, right, text);
}

export function parseChain(p, left, token) {
  if (left.with.length > 0) p.fail('wrap a logical operand with a with modifier');
  if (left.kind === 'Some' || left.kind === 'SomeIn' || left.kind === 'Every') p.fail('expected logical operand');
  const start = p.peek();
  operandStarts.add(start);
  let right;
  try {
    right = p.parseLiteral();
  } finally {
    operandStarts.delete(start);
  }
  if (right.kind === 'Some' || right.kind === 'SomeIn' || right.kind === 'Every') p.fail('expected logical operand');
  const kind = token.value === 'and' ? 'And' : 'Or';
  const expression = join(kind, left, { ...right, with: [] }, left.text + ' ' + p.text(token));
  return { ...expression, with: right.with };
}

function mapFirstOperand(node, transform) {
  if (!node[chain]) return transform(node);
  return { ...node, left: [mapFirstOperand(node.left[0], transform)] };
}

function negate(node) {
  const marker = node[group] ?? node[extendedNot];
  if (marker) return { ...node, negated: true, [extendedNot]: marker };
  return { ...node, negated: true };
}

export function parseNegation(p, parseNot, start) {
  const operand = p.peek();
  if (!p.at('{') && !p.at('(')) return parseNot(p, start);
  negationStarts.add(operand);
  try {
    const node = p.parseLiteral();
    return { ...mapFirstOperand(node, negate), text: p.text(start) };
  } finally {
    negationStarts.delete(operand);
  }
}

export function parseComprehension(p, parse, term, start) {
  const mark = p.mark();
  try {
    return parse(p, term, start);
  } catch (error) {
    if (error.code !== CODES.notImplemented || p.logic.size === 0) throw error;
    p.reset(mark);
  }
  p.expect('|');
  const body = p.parseBody(start.value === '[' ? ']' : '}');
  const text = p.text(start);
  if (Array.isArray(term)) {
    const [key, value] = term;
    return { kind: 'ObjectCompr', key, value, body, text, [fallbackComprehension]: true };
  }
  const kind = start.value === '[' ? 'ArrayCompr' : 'SetCompr';
  return { kind, term, body, text, [fallbackComprehension]: true };
}
