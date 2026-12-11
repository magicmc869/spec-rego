import { CODES } from '../../core/errors.js';
import { ASSIGN, UNIFY } from '../../core/syntax.js';
import { makeBuiltinRef } from '../../parser/expr.js';
import { parseHole } from './comprehension.js';

export const CAPTURE = Symbol('interpolation capture');

function renameWildcards(node, prefix) {
  if (node === null || typeof node !== 'object') return;
  if (node.kind === 'Var' && node.name.startsWith('_$')) {
    node.name = `_$${prefix}${node.name}`;
    if (node.text === '_') node.sourceName = '_';
  }
  if (node.kind !== 'Scalar') Object.values(node).forEach((value) => renameWildcards(value, prefix));
}

export function templateEquality(left, right) {
  return { kind: 'Call', fn: makeBuiltinRef(UNIFY), args: [left, right], infix: '=', target: null, text: right.text };
}

function capture(literal, name) {
  const output = { kind: 'Var', name, text: '' };
  const term = templateEquality(output, literal.term);
  return {
    kind: 'SetCompr', term: output, body: [{ ...literal, term }], text: literal.text, [CAPTURE]: true,
  };
}

function parseExpression(p, { source, leadingComment }, prefix) {
  let body;
  try {
    body = parseHole(source);
  } catch (error) {
    if (error?.code === CODES.compile) p.fail('empty template-string expression');
    throw error;
  }
  if (body.length !== 1) p.fail('expected } to end template string expression');
  const [literal] = body;
  if (literal.kind !== 'Expr' || literal.negated) p.fail('invalid template-string expression');
  const { term } = literal;
  if (term.kind === 'Call' && term.fn.path.length === 0 && [ASSIGN, UNIFY].includes(term.fn.head.name)) {
    p.fail('invalid assignment or unification in template-string expression');
  }
  renameWildcards(literal, prefix);
  const bareWildcard = term.kind === 'Var' && term.sourceName === '_';
  if (!bareWildcard && (literal.with.length === 0 || term.kind === 'Scalar' && !leadingComment)) return term;
  return capture(literal, `_$${prefix}capture`);
}

export function parseTemplate(p, token) {
  const after = p.peek();
  if (after.type === 'punct' && ['.', '[', '('].includes(after.value) && after.start === token.end) {
    p.fail('illegal ref (head cannot be templatestring)');
  }
  const { parts, multiline } = token.value;
  return {
    kind: 'Template', text: token.text, multiline,
    parts: parts.map((part, index) =>
      typeof part === 'string' ? part : parseExpression(p, part, `template${token.start}_${index}_`)),
  };
}
