import { CODES, compileErrors } from '../core/errors.js';
import { defineStage } from '../core/registry.js';
import { checkCallShape, walkRule, walkTerms } from './type-check/syntax.js';
import { RuleTypes } from './type-check/rules.js';
import { TypeScope } from './type-check/scope.js';

function report(messages) {
  if (messages.length) throw compileErrors(messages.map((message) => ({ code: CODES.type, message })));
}

function orderedRules(program) {
  return program.modules.map((mod, index) => [`module-${index}.rego`, mod.rules])
    .sort(([a], [b]) => a < b ? -1 : Number(a !== b))
    .flatMap(([, rules]) => rules);
}

export function checkFunctions(program) {
  const errors = [];
  const visit = (inRule) => (term, nested) => {
    if (term.kind !== 'Call') return;
    const error = checkCallShape(term, nested, program.tree, inRule);
    if (error) errors.push(error);
  };
  for (const rule of orderedRules(program)) walkRule(rule, visit(true));
  report(errors);
  walkTerms(program.query, visit(false));
  report(errors);
}

export function checkTypes(program) {
  const rules = new RuleTypes(program.tree);
  // Resolve dependencies as needed, then deliver each definition's errors in source order.
  const errors = orderedRules(program).flatMap((rule) => rules.errorsFor(rule));
  report(errors);
  report(new TypeScope(rules).checkBody(program.query));
}

defineStage('functions', checkFunctions);
defineStage('types', checkTypes);
