import { CODES, regoError } from '../../core/errors.js';
import { defineNode, ruleOf } from '../../core/registry.js';
import { refPathText } from '../../core/text.js';
import { walkData } from '../../eval/eval/lookup.js';

const trees = new WeakMap();
const diagnosing = new WeakMap();
const kind = 'CompleteRuleValue';

function adaptedRuleSet(ruleSet) {
  if (ruleSet?.kind !== 'complete') return ruleSet;
  if (ruleSet.default !== null && ruleOf('default')?.value === undefined) return ruleSet;
  if (ruleSet.rules.some((rule) => rule.else !== null) && ruleOf('else')?.values === undefined) return ruleSet;

  // G01 evaluates the rule's value inside its existing dependency trampoline.
  // The adapter runs the original definitions via the complete-rule registry.
  const adapter = { body: [], value: { kind, ruleSet }, assign: true, else: null };
  return { ...ruleSet, rules: [adapter] };
}

function evaluationTree(tree) {
  if (trees.has(tree)) return trees.get(tree);
  const root = { ...tree, children: new Map() };
  for (const pending = [[tree, root]]; pending.length > 0;) {
    const [original, node] = pending.pop();
    node.rules = adaptedRuleSet(original.rules);
    for (const [key, child] of original.children) {
      const copy = { ...child, children: new Map() };
      node.children.set(key, copy);
      pending.push([child, copy]);
    }
  }
  trees.set(tree, root);
  return root;
}

function* evaluateComplete({ ruleSet }, env) {
  if (diagnosing.get(env.ctx)?.has(ruleSet)) {
    const path = refPathText(ruleSet.path);
    throw regoError(CODES.recursion, `rule ${path} is recursive: ${path} -> ${path}`);
  }
  const value = ruleOf('complete').value(ruleSet, env.ctx);
  if (value !== undefined) yield [value, env];
}

defineNode(kind, evaluateComplete);

// Once a conflict exists, a dependency error ends diagnostic collection. Give
// that dependency its own trampoline so the error reaches the collector.
export function withDiagnosticDependencies(ruleSet, ctx, run) {
  if (!ctx.resolving) return run();
  const active = diagnosing.get(ctx) ?? new Set();
  diagnosing.set(ctx, active);
  active.add(ruleSet);
  ctx.resolving = false;
  try {
    return run();
  } finally {
    ctx.resolving = true;
    active.delete(ruleSet);
  }
}

export function extendRef(evaluateRef) {
  return function* evaluateCompleteRef(node, env) {
    const { head, path } = node;
    const { program, data } = env.ctx;
    if (head.kind === 'Var' && head.name === 'data' && !env.isBound('data') && program.tree) {
      yield* walkData(path, 0, evaluationTree(program.tree), data, env);
    } else {
      yield* evaluateRef(node, env);
    }
  };
}
