import { evalBody, evaluate } from '../core/eval.js';
import { defineNode, defineSyntax } from '../core/registry.js';
import { setOf } from '../core/value.js';

function parseSetComprehension(p, term, open) {
  p.expect('|');
  if (p.at('}')) p.fail('found empty body');
  const body = p.parseBody('}');
  return { kind: 'SetCompr', term, body, text: p.text(open) };
}

function* elements({ term, body }, env) {
  for (const solution of evalBody(body, env)) {
    for (const [value] of evaluate(term, solution)) yield value;
  }
}

function* evaluateSetComprehension(node, env) {
  // Only the collected set escapes the comprehension's scope.
  yield [setOf(elements(node, env)), env];
}

defineSyntax('comprehension', 'set', parseSetComprehension);
defineNode('SetCompr', evaluateSetComprehension);
