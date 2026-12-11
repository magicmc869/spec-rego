import { treeNodeAt } from '../compiler/modules.js';
import { Env } from '../core/env.js';
import { evalBody, first } from '../core/eval.js';
import { defineRule, extendNode, ruleOf } from '../core/registry.js';
import { emitResult, evalArgs } from '../eval/eval/builtins.js';

function value(ruleSet, ctx) {
  const fallback = ruleSet.default;
  if (fallback === null) return undefined;

  for (const env of evalBody(fallback.body, Env.of(ctx))) {
    if (fallback.value === null) return true;
    const result = first(fallback.value, env);
    if (result !== undefined) return result[0];
  }
  return undefined;
}

defineRule('default', { value });

function* callWithDefault(evaluateCall, node, ruleSet, env) {
  const arity = ruleSet.default.args.length;
  if (node.args.length < arity || node.args.length > arity + 1) return;
  const output = node.args[arity] ?? null;
  for (const [values, bound] of evalArgs(node.args.slice(0, arity), env)) {
    // Delegate this input tuple to G01 with its bindings already resolved.
    const args = values.map((value) => ({ kind: 'Scalar', value }));
    if (output !== null) args.push(output);
    let found = false;
    for (const result of evaluateCall({ ...node, args }, bound)) {
      found = true;
      yield result;
    }
    if (!found) yield* emitResult(value(ruleSet, bound.ctx), output, bound);
  }
}

// G01 handles calls directly. A registered function evaluator owns fallback
// dispatch once the function leaf supplies the rule registry entry.
extendNode('Call', (evaluateCall) => function* evaluateDefaultCall(node, env) {
  const evaluator = ruleOf('function');
  if (node.target?.kind === 'function' && !(typeof evaluator === 'object' && evaluator.call)) {
    const { tree } = env.ctx.program;
    const ruleSet = treeNodeAt(tree, node.target.path)?.rules;
    if (ruleSet?.default) {
      yield* callWithDefault(evaluateCall, node, ruleSet, env);
      return;
    }
  }
  yield* evaluateCall(node, env);
});
