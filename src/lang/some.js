import { CODES, RegoError } from '../core/errors.js';
import { evaluate } from '../core/eval.js';
import { defineHook, defineNode, defineSyntax, nodeOf, syntaxOf } from '../core/registry.js';
import { INFIX } from '../core/syntax.js';
import { compileSome } from './some/usage.js';

function inspectDeclaration(p) {
  const mark = p.mark();
  try {
    const first = p.parseTerm(INFIX.in.power + 1);
    if (p.accept(',')) p.parseTerm(INFIX.in.power + 1);
    return { membership: p.at('in'), call: first.kind === 'Call' };
  } catch (error) {
    if (!(error instanceof RegoError) || error.code !== CODES.parse) throw error;
    return { membership: false, call: false };
  } finally {
    p.reset(mark);
  }
}

function parseSome(p, start) {
  const { membership, call } = inspectDeclaration(p);
  // The membership parser starts at the first pattern, with the Some token
  // available as the start of the literal's source span.
  if (membership) return syntaxOf('literal', 'some in')(p, start);
  if (call) p.fail('expected a variable declaration or membership expression');

  const vars = [];
  do {
    const token = p.expect('ident');
    const name = token.value === '_' ? p.freshWildcard() : token.value;
    vars.push({ kind: 'Var', text: token.text, name });
  } while (p.accept(','));
  if (p.at('with')) {
    const next = p.peek(1);
    const field = p.peek().end === next.start && ['.', '['].includes(next.value);
    if (!field) p.fail('unexpected with keyword');
    // An adjacent ref suffix makes this the head of the next expression.
    p.peek().type = 'ident';
  }
  return { kind: 'Some', text: p.text(start), vars, negated: false, with: [] };
}

function* evalSome(_literal, env) {
  // The locals stage has already established the scope of each name.
  yield env;
}

defineSyntax('literal', 'some', parseSome);
defineNode('Some', evalSome);
defineNode('SomeRoot', (term, env) => nodeOf('Var')(term, env));
defineNode('SomeCapture', ({ term }, env) => evaluate(term, env));
defineHook('some-declarations', compileSome);
