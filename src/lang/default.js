import { treeNodeAt } from '../compiler/modules.js';
import { Env } from '../core/env.js';
import { evalBody, first } from '../core/eval.js';
import { defineRule, extendNode, extendStage, ruleOf } from '../core/registry.js';
import { keyOf } from '../core/value.js';
import { emitResult, evalArgs } from '../eval/eval/builtins.js';
import { extendDefaultDeclarations } from './default/declarations.js';
import { mayMatch, prepareOutput, scalar } from './default/output.js';
import { extendDefaultRefs } from './default/refs.js';
import { defaultTerm } from './default/value.js';

function value(ruleSet, ctx) {
  const fallback = ruleSet.default;
  if (fallback === null) return undefined;

  for (const env of evalBody(fallback.body, Env.of(ctx))) {
    if (fallback.value === null) return true;
    const result = first(defaultTerm(fallback.value, env), env);
    if (result !== undefined) return result[0];
  }
  return undefined;
}

defineRule('default', { value });
extendStage('modules', (compile) => extendDefaultDeclarations(extendDefaultRefs(compile)));

function functionCache(ruleSet, ctx) {
  let cache = ctx.cache.get(ruleSet);
  if (cache === undefined) {
    cache = new Map();
    ctx.cache.set(ruleSet, cache);
  }
  return cache;
}

function* accept(value, output, env, cache, key) {
  for (const result of emitResult(value, output, env)) {
    cache.set(key, value);
    yield result;
  }
}

function* resolveCall(evaluateCall, node, ruleSet, args, output, env, key) {
  const cache = functionCache(ruleSet, env.ctx);
  if (cache.has(key)) {
    yield* emitResult(cache.get(key), output, env);
    return;
  }

  // The credited evaluator returns the regular value when called without an
  // output argument. Keep it so a successful match can cache the value itself.
  const [regular] = ruleSet.rules;
  if (mayMatch(regular, output, env)) {
    for (const [value, bound] of evaluateCall({ ...node, args }, env)) {
      yield* accept(value, output, bound, cache, key);
    }
  }
  if (!cache.has(key)) yield* accept(value(ruleSet, env.ctx), output, env, cache, key);
}

function* callWithDefault(evaluateCall, node, ruleSet, env) {
  const arity = ruleSet.default.args.length;
  if (node.args.length < arity || node.args.length > arity + 1) return;
  const output = node.args[arity] ?? null;
  for (const [values, bound] of evalArgs(node.args.slice(0, arity), env)) {
    const args = values.map(scalar);
    const key = JSON.stringify(values.map(keyOf));
    for (const [pattern, caller] of prepareOutput(output, bound)) {
      yield* resolveCall(evaluateCall, node, ruleSet, args, pattern, caller, key);
    }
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
