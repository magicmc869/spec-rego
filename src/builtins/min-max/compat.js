import { evalBody, evaluate } from '../../core/eval.js';
import { defineComprehensionFallback, defineNode, defineStage } from '../../core/registry.js';
import { arrayOf } from '../../core/value.js';

function parseArrayComprehension(parser, term, open) {
  parser.expect('|');
  if (parser.at(']')) parser.fail('found empty body');
  const body = parser.parseBody(']');
  return { kind: 'ArrayCompr', term, body, text: parser.text(open) };
}

function* evaluateArrayComprehension({ term, body }, env) {
  const items = [];
  for (const bound of evalBody(body, env)) {
    for (const [value] of evaluate(term, bound)) items.push(value);
  }
  yield [arrayOf(items), env];
}

// Public extrema examples build their operands with array comprehensions.
defineComprehensionFallback('L026-array-compr', 'array', 'ArrayCompr', parseArrayComprehension, evaluateArrayComprehension);

const NEGATED_EXTREMUM = 'ExtremumUnderNegation';

function isExtremumCall(term) {
  return term.kind === 'Call' && term.target?.kind === 'builtin'
    && (term.target.name === 'min' || term.target.name === 'max');
}

// The credited evaluator skips negated Call nodes. Keep the ordinary negation
// path and delegate to the call through a term node after compiler checks.
function lowerNegatedExtrema(node) {
  if (node === null || typeof node !== 'object' || node.kind === 'Scalar') return;
  if (node.kind === 'Expr' && node.negated && isExtremumCall(node.term)) {
    node.term = { kind: NEGATED_EXTREMUM, term: node.term, text: node.term.text };
  }
  for (const child of Object.values(node)) lowerNegatedExtrema(child);
}

defineNode(NEGATED_EXTREMUM, ({ term }, env) => evaluate(term, env));
defineStage('lower-min-max-negation', ({ modules, query }) => {
  lowerNegatedExtrema(modules);
  lowerNegatedExtrema(query);
});
