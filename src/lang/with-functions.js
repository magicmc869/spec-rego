// Function mock scoping follows OPA v1.23.0's v1/topdown/eval.go and cache.go.
// Copyright The OPA Authors. Licensed under Apache-2.0 (see NOTICE.md).

import { CODES, RegoError, regoError } from '../core/errors.js';
import { evaluate } from '../core/eval.js';
import { defineHook, defineNode, defineSyntax, extendNode, extendStage } from '../core/registry.js';
import { holds } from '../core/value.js';
import { emitResult, evalArgs } from '../eval/eval/builtins.js';
import { accepts, outputPatterns, scalar } from './functions/output.js';
import { callableOf, callKey } from './with-functions/callable.js';
import {
  compileFunctionModifiers, evaluateWithFunctionBody, evaluateWithFunctionValue, lowerFunctionModifiers,
} from './with-functions/compile.js';

function replaceFunction(target, value, ctx) {
  const callable = callableOf(target, ctx.program.tree);
  const replacement = callableOf(value, ctx.program.tree);
  const overrides = new Map(ctx.overrides);
  overrides.set(callKey(callable.target), { arity: callable.arity, replacement, value });
  return overrides;
}

function* invokeReplacement(callable, args, output, env) {
  const { target, ref } = callable;
  if (target.kind === 'builtin' && (target.name === 'eq' || target.name === 'assign')) {
    throw regoError(CODES.evalInternal, `unsupported built-in: ${target.name}`);
  }

  // OPA's replacement call runs in an empty group of function mocks.
  // Document scopes and builtin errors still belong to the surrounding query.
  const context = env.ctx.derive({ overrides: null });
  const terms = args.map(scalar);
  if (output !== null) terms.push(output);
  const call = { kind: 'Call', text: '', fn: ref, args: terms, target, infix: null };
  try {
    for (const [result, bound] of evaluate(call, env.withContext(context))) {
      yield [result, bound.withContext(env.ctx)];
    }
  } catch (error) {
    // The credited arithmetic fallback throws directly for errors such as div by zero.
    if (target.kind !== 'builtin' || !(error instanceof RegoError) ||
        (error.code !== CODES.evalBuiltin && error.code !== CODES.evalType) || context.strict) throw error;
  }
}

function* evaluateReplacement(call, env, { arity, replacement, value }) {
  if (call.args.length < arity || call.args.length > arity + 1) return;
  const output = call.args[arity] ?? null;
  for (const [args, bound] of evalArgs(call.args.slice(0, arity), env)) {
    // Evaluate any refs and calls in the output pattern in the caller's scope.
    for (const [constraint, caller] of outputPatterns(output, bound)) {
      const pattern = constraint?.pattern ?? null;
      if (replacement === undefined) yield* emitResult(value, pattern, caller);
      else yield* invokeReplacement(replacement, args, pattern, caller);
    }
  }
}

function overriddenCall(call, env, expected) {
  const { target } = call;
  // Assignment syntax is rewritten as unification by OPA before evaluation.
  if (target == null || target.name === 'assign') return undefined;
  const override = env.ctx.overrides?.get(callKey(target));
  if (override === undefined) return undefined;
  if (expected === undefined || call.args.length !== override.arity) {
    return evaluateReplacement(call, env, override);
  }
  const term = { ...call, args: [...call.args, scalar(expected)] };
  return constrainedValues(evaluateReplacement(term, env, override), expected);
}

function* constrainedValues(values, expected) {
  for (const [, env] of values) yield [expected, env];
}

function* constrainReplacement(values, output) {
  for (const [value, env] of values) {
    if (accepts(output, value)) yield [output.expected === undefined ? value : output.expected, env];
  }
}

defineHook('with-function', replaceFunction);
defineNode('WithFunctionBody', evaluateWithFunctionBody);
defineNode('WithFunctionValue', evaluateWithFunctionValue);
defineSyntax('term', 'contains', (parser, token) => {
  // The keyword also names a builtin. Bare references are accepted on the
  // replacement side of a modifier, while calls use the credited parser.
  if (parser.peek(-2)?.value !== 'as') parser.fail(`unexpected token ${JSON.stringify(token.text)}`);
  return { kind: 'Var', name: token.value, text: token.text };
});
extendStage('modules', compileFunctionModifiers);
extendStage('with-query', lowerFunctionModifiers);
extendNode('Call', (run) => (call, env) => overriddenCall(call, env) ?? run(call, env));
extendNode('ConstrainedFunctionResult', (run) => (node, env) => {
  const { term, output } = node;
  const values = term.kind === 'Call' ? overriddenCall(term, env, output.expected) : undefined;
  return values === undefined ? run(node, env) : constrainReplacement(values, output);
});
extendNode('Expr', (run) => function* evaluateExpr(literal, env) {
  const { term } = literal;
  const replacement = term.kind === 'Call' ? overriddenCall(term, env) : undefined;
  if (replacement === undefined) yield* run(literal, env);
  else for (const [value, bound] of replacement) if (holds(value)) yield bound;
});
