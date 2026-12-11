import { Env } from '../core/env.js';
import { evalBody, evaluate } from '../core/eval.js';
import { defineNode, defineRule } from '../core/registry.js';
import { setOf } from '../core/value.js';

function* elements(rules, ctx) {
  for (const rule of rules) {
    for (const env of evalBody(rule.body, Env.of(ctx))) {
      for (const [element] of evaluate(rule.key, env)) yield element;
    }
  }
}

function value(ruleSet, ctx) {
  if (!ctx.cache.has(ruleSet)) ctx.cache.set(ruleSet, setOf(elements(ruleSet.rules, ctx)));
  return ctx.cache.get(ruleSet);
}

// The credited evaluator uses only the first set definition. Give it a single
// evaluation rule that enumerates the original definitions in compiler order.
function prepare(ruleSet) {
  const { rules } = ruleSet;
  if (rules.length < 2) return;
  const first = rules[0];
  const key = { kind: 'PartialSetElements', text: first.key.text, rules };
  ruleSet.rules = [{ ...first, body: [], key }];
}

defineNode('PartialSetElements', function* (node, env) {
  for (const element of elements(node.rules, env.ctx)) yield [element, env];
});
defineRule('set', { value, prepare });
