import { evalBody } from '../core/eval.js';
import { defineNode, defineStage, defineSyntax, extendSyntax } from '../core/registry.js';
import { checkLogic, lowerLogic } from './logic-ops/check.js';
import { evalArray, evalObject, evalSet } from './logic-ops/comprehensions.js';
import { group, parseBlock, parseChain, parseComprehension, parseGroup, parseNegation } from './logic-ops/parse.js';
import { scopeFor } from './logic-ops/scope.js';
import { evalSetAlternatives } from './logic-ops/set-rules.js';

function succeeds(body, env) {
  for (const _ of evalBody(body, env)) return true;
  return false;
}

function* evalAnd(node, env) {
  const { left, right } = node;
  const scoped = node[group] === 'block' ? scopeFor(left, env) : env;
  if (succeeds(left, scoped) && succeeds(right, env)) yield env;
}

function* evalOr({ left, right }, env) {
  if (succeeds(left, env) || succeeds(right, env)) yield env;
}

defineSyntax('logic', 'and', parseChain);
defineSyntax('logic', 'or', parseChain);
extendSyntax('literal', 'not', parseNegation);
defineSyntax('literal', '{', parseBlock);
defineSyntax('literal', '(', parseGroup);
for (const key of ['array', 'set', 'object']) extendSyntax('comprehension', key, parseComprehension);
defineStage('logic', checkLogic);
defineStage('lower-logic', lowerLogic);
defineNode('LogicAnd', evalAnd);
defineNode('LogicOr', evalOr);
defineNode('LogicArrayCompr', evalArray);
defineNode('LogicSetCompr', evalSet);
defineNode('LogicObjectCompr', evalObject);
defineNode('LogicSetAlternatives', evalSetAlternatives);
