import { Env } from '../core/env.js';
import { CODES, notImplemented, RegoError, regoError } from '../core/errors.js';
import { evalLiteral, evaluate, first } from '../core/eval.js';
import { defineRule, extendRule, ruleOf } from '../core/registry.js';
import { refPathText } from '../core/text.js';
import { equal, keyOf } from '../core/value.js';
import { conflictError, MAX_CONFLICT_VALUES } from './else/conflict.js';
import { accepts, constrainResult, scalar } from './functions/output.js';
import { unifyTerms } from './unify.js';

function bindTuple(patterns, values, env) {
  if (patterns.length === 0) return [env];
  return unifyTerms({ kind: 'ArrayTerm', items: patterns }, scalar(values), env);
}

function* collectBuiltinErrors(env, run) {
  try {
    yield* run();
  } catch (error) {
    // The credited evaluator can throw builtin errors directly. Record them
    // so the query can report them in strict mode.
    if (error.code !== CODES.evalBuiltin && error.code !== CODES.evalType) throw error;
    if (env.ctx.builtinErrors.at(-1) !== error) env.ctx.builtinErrors.push(error);
  }
}

function* branchBody(body, env, index = 0) {
  if (index === body.length) {
    yield env;
    return;
  }
  // A failed literal discards this binding. Earlier literals may yield more.
  for (const bound of collectBuiltinErrors(env, () => evalLiteral(body[index], env))) {
    yield* branchBody(body, bound, index + 1);
  }
}

function* branchValues(branch, env, args, output) {
  for (const matched of bindTuple(branch.args ?? [], args, env)) {
    const bindings = [];
    const term = constrainResult(branch.value, output, matched, bindings);
    if (term === undefined || (term === null && !accepts(output, true))) continue;
    for (const seed of bindTuple(bindings.map(([pattern]) => pattern), bindings.map(([, value]) => value), matched)) {
      for (const bound of branchBody(branch.body, seed)) {
        if (term === null) yield true;
        else for (const [value] of collectBuiltinErrors(bound, () => evaluate(term, bound))) {
          if (accepts(output, value)) yield value;
        }
      }
    }
  }
}

function* definitionValues(rule, env, args, output) {
  for (let branch = rule; branch !== null; branch = branch.else) {
    let produced = false;
    for (const value of collectBuiltinErrors(env, () => branchValues(branch, env, args, output))) {
      produced = true;
      yield { rule: branch, value };
    }
    if (produced) return;
  }
}

function* values(rule, env, args, output = null) {
  for (const result of definitionValues(rule, Env.of(env.ctx), args, output)) yield result.value;
}

function isLiteral(term) {
  switch (term.kind) {
    case 'Scalar': return true;
    case 'ArrayTerm':
    case 'SetTerm': return term.items.every(isLiteral);
    case 'ObjectTerm': return term.entries.every(([key, value]) => isLiteral(key) && isLiteral(value));
    default: return false;
  }
}

function fixedValue(rule, env) {
  if (rule.value === null) return true;
  return isLiteral(rule.value) ? first(rule.value, env)?.[0] : undefined;
}

function sameFixedValue(rules, env) {
  const value = fixedValue(rules[0], env);
  if (value === undefined) return false;
  for (const root of rules) {
    for (let branch = root; branch !== null; branch = branch.else) {
      const head = fixedValue(branch, env);
      if (head === undefined || !equal(value, head)) return false;
    }
  }
  return true;
}

// Conflict diagnostics replay definitions as in OPA v1.23.0, v1/topdown/conflicts.go.
// Copyright 2026 The OPA Authors. Licensed under Apache-2.0 (see NOTICE.md).
function conflictDetails(ruleSet, args, ctx, output) {
  const found = [];
  const errorCount = ctx.builtinErrors.length;
  const env = Env.of(ctx.derive({}));
  try {
    for (const root of ruleSet.rules) {
      for (const result of definitionValues(root, env, args, output)) {
        if (found.length === 0) found.push(result);
        else if (!equal(found[0].value, result.value)) {
          found.push(result);
          break;
        }
      }
      if (found.length > MAX_CONFLICT_VALUES) break;
    }
  } catch (error) {
    if (!(error instanceof RegoError)) throw error;
  } finally {
    ctx.builtinErrors.length = errorCount;
  }
  return found;
}

function resolve(ruleSet, args, ctx, output) {
  const env = Env.of(ctx);
  const firstOnly = sameFixedValue(ruleSet.rules, env);
  let result;
  for (const root of ruleSet.rules) {
    for (const next of definitionValues(root, env, args, output)) {
      if (firstOnly) return next.value;
      if (result === undefined) result = next;
      else if (!equal(result.value, next.value)) {
        if (ctx.strict && ctx.builtinErrors.length > 0) throw ctx.builtinErrors[0];
        const found = conflictDetails(ruleSet, args, ctx, output);
        throw conflictError(ruleSet, found.length >= 2 ? found : [result, next], ctx.program.modules);
      }
    }
  }

  if (result !== undefined) return result.value;
  if (ruleSet.default === null) return undefined;
  const fallback = ruleOf('default')?.value;
  if (fallback === undefined) notImplemented('L008-default');
  const value = fallback(ruleSet, ctx);
  return value !== undefined && accepts(output, value) ? value : undefined;
}

function value(ruleSet, ctx) {
  if (!ctx.cache.has(ruleSet)) ctx.cache.set(ruleSet, resolve(ruleSet, [], ctx, null));
  return ctx.cache.get(ruleSet);
}

function* call(ruleSet, args, { ctx }, output = null) {
  if (!ctx.cache.has(ruleSet)) ctx.cache.set(ruleSet, new Map());
  const cache = ctx.cache.get(ruleSet);
  const key = JSON.stringify(args.map(keyOf));
  if (!cache.has(key)) {
    const depth = ctx.fnDepth ?? 0;
    if (depth >= 100) throw regoError(CODES.recursion, `function ${refPathText(ruleSet.path)} is recursive`);
    ctx.fnDepth = depth + 1;
    try {
      const result = resolve(ruleSet, args, ctx, output);
      if (result !== undefined) cache.set(key, result);
    } finally {
      ctx.fnDepth = depth;
    }
  }
  const result = cache.get(key);
  if (result !== undefined && accepts(output, result)) yield result;
}

function hasChain(ruleSet) {
  return ruleSet.rules.some((rule) => rule.else !== null);
}

defineRule('else', { values, value, call });
extendRule('complete', (original) => ({
  ...original,
  value: (ruleSet, ctx) => hasChain(ruleSet) ? value(ruleSet, ctx) : original.value(ruleSet, ctx),
}));
extendRule('function', (original) => ({
  ...original,
  call: (ruleSet, args, env, output) => hasChain(ruleSet) ?
    call(ruleSet, args, env, output) : original.call(ruleSet, args, env, output),
}));
