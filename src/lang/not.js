import { evalBody } from '../core/eval.js';
import { defineNode, defineSyntax } from '../core/registry.js';
import { lowerNegation, prepareNegation } from './not/compile.js';
import { operandHolds, operandInstances } from './not/operand.js';
import { parseNot } from './not/parse.js';

function* evalNot({ operand }, env) {
  for (const [inner, prepared] of operandInstances(operand, env)) {
    if (!operandHolds(inner, prepared)) yield env;
  }
}

function* evalNegationOr(literal, env) {
  let matched = false;
  for (const result of evalBody(literal.left, env)) {
    matched = true;
    yield result;
  }
  if (!matched) yield* evalBody(literal.right, env);
}

defineSyntax('literal', 'not', parseNot);
defineNode('Not', Object.assign(evalNot, { prepare: prepareNegation, lower: lowerNegation }));
defineNode('NegationOr', evalNegationOr);
