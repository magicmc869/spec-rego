import { Env } from '../../core/env.js';
import { evalBody, evaluate } from '../../core/eval.js';
import { defineNode, defineStage } from '../../core/registry.js';

const ALTERNATIVES = 'PartialSetAlternatives';

function* evaluateAlternatives(term, env) {
  for (const rule of term.rules) {
    for (const bound of evalBody(rule.body, Env.of(env.ctx))) {
      yield* evaluate(rule.key, bound);
    }
  }
}

// The credited evaluator visits one definition per partial set. Give that definition
// a key which yields every original alternative, each with its own local bindings.
function lowerPartialSetRules({ tree }) {
  const pending = [tree];
  while (pending.length > 0) {
    const node = pending.pop();
    for (const child of node.children.values()) pending.push(child);
    const set = node.rules;
    if (set?.kind !== 'set' || set.rules.length < 2) continue;
    const [first] = set.rules;
    const key = { kind: ALTERNATIVES, text: first.key.text, rules: set.rules };
    node.rules = { ...set, rules: [{ ...first, key, body: [] }] };
  }
}

defineNode(ALTERNATIVES, evaluateAlternatives);
defineStage('lower-partial-set-rules', lowerPartialSetRules);
