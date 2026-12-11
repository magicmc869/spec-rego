import { evalBody, evaluate } from '../core/eval.js';
import { defineNode, defineSyntax } from '../core/registry.js';
import { arrayOf } from '../core/value.js';
import { prepareComprehension } from './array-compr/body.js';

function parseArrayComprehension(p, term, open) {
  // The collections leaf leaves the pipe in place. The parser fallback consumes it.
  p.accept('|');
  if (p.at(']')) p.fail('found empty body');
  const body = p.parseBody(']');
  return { kind: 'ArrayCompr', term, body, text: p.text(open) };
}

function* evaluateArrayComprehension(node, env) {
  const { term, body } = prepareComprehension(node);
  const items = [];
  for (const local of evalBody(body, env)) {
    for (const [value] of evaluate(term, local)) items.push(value);
  }
  // Each body solution contributes in order. Its bindings stay inside the comprehension.
  yield [arrayOf(items), env];
}

defineSyntax('comprehension', 'array', parseArrayComprehension);
defineNode('ArrayCompr', evaluateArrayComprehension);
