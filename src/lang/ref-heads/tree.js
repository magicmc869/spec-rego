import { ruleOf } from '../../core/registry.js';
import { compare } from '../../core/value.js';
import { prepareHead } from './heads.js';

const definitions = new WeakMap();
const refAncestors = new WeakSet();

function prepare(node, modules) {
  const children = [...node.children.values()].sort((a, b) => compare(a.key, b.key));
  const descendants = children.flatMap((child) => prepare(child, modules));
  const ruleSet = node.rules;
  if (children.some((child) => refAncestors.has(child))) refAncestors.add(node);
  if (ruleSet === null || ruleSet.kind === 'function') return descendants;

  const rules = [...ruleSet.rules, ...descendants];
  const hasRef = ruleSet.kind === 'ref' || ruleSet.rules.some((rule) => rule.kind === 'ref');
  if (hasRef || (ruleSet.kind === 'object' && descendants.length > 0)) {
    ruleSet.kind = 'ref';
    refAncestors.add(node);
    // OPA indexes the rules at the prefix first, followed by descendants in key order.
    const heads = rules.map((rule) => {
      const prefix = modules[rule.module].package.path;
      const head = { kind: 'Scalar', text: rule.ref.head.text, value: rule.ref.head.name };
      const path = [...prefix, head, ...rule.ref.path].slice(ruleSet.path.length);
      return prepareHead(rule, path);
    });
    const maxDepth = heads.reduce((depth, head) => Math.max(depth, head.terms.length - Number(!head.set)), 0);
    definitions.set(ruleSet, { heads, maxDepth, lookupCacheKey: {} });
    // The credited document walker can materialize an extent through a
    // complete rule with one value term.
    node.rules = {
      ...ruleSet,
      kind: 'complete',
      rules: [{ body: [], assign: true, else: null, value: { kind: 'RefHeadDocument', ruleSet } }],
    };
    definitions.set(node.rules, definitions.get(ruleSet));
  } else if (ruleSet.kind === 'set') {
    ruleOf('set')?.prepare?.(ruleSet);
  }
  return rules;
}

export function prepareTree(program) {
  prepare(program.tree, program.modules);
}

export function definitionsOf(ruleSet) {
  return definitions.get(ruleSet);
}

export const includesRefHead = (node) => refAncestors.has(node);
