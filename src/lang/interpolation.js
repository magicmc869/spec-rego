import { CODES, regoError } from '../core/errors.js';
import { evalBody, evaluate } from '../core/eval.js';
import { operandOf } from '../core/operands.js';
import {
  defineBuiltin, defineComprehensionFallback, defineLexeme, defineNode, defineStage, defineSyntax,
} from '../core/registry.js';
import { textOf } from '../core/text.js';
import { equal, RegoSet, typeName } from '../core/value.js';
import { comprehensionParser, evaluateComprehension } from './interpolation/comprehension.js';
import { lexTemplate } from './interpolation/lex.js';
import { lowerTemplateHeads, lowerTemplateTerms } from './interpolation/lower.js';
import { CAPTURE, parseTemplate } from './interpolation/parse.js';
import { TEMPLATE_BUILTIN, validateTemplates } from './interpolation/validate.js';
import { evaluateTemplateWith } from './interpolation/with.js';

const MISSING = '<undefined>';

function multipleOutputs() {
  return regoError(CODES.evalConflict, 'template-strings must not produce multiple outputs');
}

function render(value) {
  return typeof value === 'string' ? value : textOf(value);
}

function renderOperand(value) {
  const type = typeName(value);
  if (type === 'set') return value.size > 0 ? render(value.values()[0]) : MISSING;
  if (type === 'array' || type === 'object') throw regoError(CODES.evalInternal, `illegal argument type: ${type}`);
  return render(value);
}

function templateString([parts]) {
  operandOf(TEMPLATE_BUILTIN, 1, parts, 'array');
  const text = parts.map(renderOperand);
  if (parts.some((part) => part instanceof RegoSet && part.size > 1)) throw multipleOutputs();
  return text.join('');
}

function* capturedValues(part, env) {
  if (part[CAPTURE]) {
    for (const bound of evalBody(part.body, env)) yield* evaluate(part.term, bound);
  } else {
    yield* evaluate(part, env);
  }
}

function renderExpression(part, env) {
  let value;
  for (const [result] of capturedValues(part, env)) {
    if (value !== undefined && !equal(value, result)) throw multipleOutputs();
    if (value === undefined) value = result;
  }
  return value === undefined ? MISSING : render(value);
}

function* evaluateTemplate(term, env) {
  const parts = term.parts.map((part) => typeof part === 'string' ? part : renderExpression(part, env));
  yield [parts.join(''), env];
}

defineLexeme('$', lexTemplate);
defineSyntax('term', 'template', parseTemplate);
defineNode('Template', evaluateTemplate);
defineComprehensionFallback('array', comprehensionParser('ArrayCompr'));
defineComprehensionFallback('set', comprehensionParser('SetCompr'));
defineComprehensionFallback('object', comprehensionParser('ObjectCompr'));
defineNode('TemplateComprehension', evaluateComprehension);
defineNode('TemplateWith', evaluateTemplateWith);
defineStage('template-heads', lowerTemplateHeads);
defineStage('templates', validateTemplates);
defineStage('lower-templates', lowerTemplateTerms);
defineBuiltin(TEMPLATE_BUILTIN, { fn: templateString });
