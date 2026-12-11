import { evalBody, evaluate } from '../../core/eval.js';

const elementName = '$logic-set-element';

// The credited evaluator reads one definition of a partial set. Present the
// alternatives of a set using logical bodies as one stream of element bindings.
export function mergeLogicSetRules(node, logicRules) {
  const set = node.rules;
  if (set?.kind === 'set' && set.rules.length > 1 && set.rules.some((rule) => logicRules.has(rule))) {
    const alternatives = set.rules;
    const [first] = alternatives;
    const key = { kind: 'Var', name: elementName, text: first.key.text };
    const body = [{ kind: 'LogicSetAlternatives', alternatives, with: [], negated: false }];
    set.rules = [{ ...first, key, body }];
  }
  for (const child of node.children.values()) mergeLogicSetRules(child, logicRules);
}

export function* evalSetAlternatives({ alternatives }, env) {
  for (const rule of alternatives) {
    for (const bound of evalBody(rule.body, env)) {
      for (const [value] of evaluate(rule.key, bound)) yield env.bind(elementName, value);
    }
  }
}
