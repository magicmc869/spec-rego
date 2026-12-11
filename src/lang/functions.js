import { treeNodeAt } from '../compiler/modules.js';
import { Env } from '../core/env.js';
import { CODES, RegoError, notImplemented, regoError } from '../core/errors.js';
import { evalBody, evaluate, first } from '../core/eval.js';
import { defineNode, defineRule, extendNode, ruleOf } from '../core/registry.js';
import { refPathText } from '../core/text.js';
import { equal, keyOf } from '../core/value.js';
import { evalArgs } from '../eval/eval/builtins.js';
import { conflictError, MAX_VALUES } from './functions/conflict.js';
import { accepts, constrainResult, outputPatterns, scalar } from './functions/output.js';
import { unifyTerms } from './unify.js';

function* bindArguments(patterns, args, env, index = 0) {
  if (index === patterns.length) {
    yield env;
    return;
  }
  for (const bound of unifyTerms(patterns[index], scalar(args[index]), env)) {
    yield* bindArguments(patterns, args, bound, index + 1);
  }
}

function* evaluateConstrainedResult({ term, output }, env) {
  const values = term.kind === 'Call' && term.target?.kind === 'function'
    ? evaluateFunctionCall(term, env, output) : evaluate(term, env);
  for (const [value, bound] of values) {
    if (accepts(output, value)) yield [output.expected === undefined ? value : output.expected, bound];
  }
}

function bindResults(bindings, env) {
  for (const [term, value] of bindings) {
    const bound = env.lookup(term.name);
    if (bound === undefined) env = env.bind(term.name, value);
    else if (!equal(bound, value)) return undefined;
  }
  return env;
}

function* definitionValues(rule, args, env, output) {
  if (rule.else !== null) {
    const chain = ruleOf('else');
    if (chain?.values === undefined) notImplemented('L017-else');
    for (const value of chain.values(rule, env, args)) {
      if (accepts(output, value)) yield value;
    }
    return;
  }

  const constant = staticResult(rule, env);
  if (constant !== undefined && !accepts(output, constant)) return;
  for (const matched of bindArguments(rule.args, args, env)) {
    const bindings = [];
    const term = constrainResult(rule.value, output, matched, bindings);
    if (term === undefined) continue;
    const seed = bindResults(bindings, matched);
    if (seed === undefined) continue;
    for (const bound of evalBody(rule.body, seed)) {
      if (term === null) yield true;
      else {
        for (const [value] of evaluate(term, bound)) {
          if (accepts(output, value)) yield value;
        }
      }
    }
  }
}

function isLiteral(term) {
  switch (term.kind) {
    case 'Scalar': return true;
    case 'ArrayTerm':
    case 'SetTerm': return term.items.every(isLiteral);
    case 'ObjectTerm': return term.entries.every((pair) => pair.every(isLiteral));
    default: return false;
  }
}

function staticResult(rule, env) {
  if (rule.else !== null) return undefined;
  if (rule.value === null) return true;
  return isLiteral(rule.value) ? first(rule.value, env)?.[0] : undefined;
}

function agreesOnResult(rules, env) {
  if (rules.length === 0) return false;
  const value = staticResult(rules[0], env);
  return value !== undefined && rules.slice(1).every((rule) => {
    const other = staticResult(rule, env);
    return other !== undefined && equal(other, value);
  });
}

// Conflict replay follows OPA v1.23.0's v1/topdown/conflicts.go.
// Copyright 2026 The OPA Authors. Licensed under Apache-2.0 (see NOTICE.md).
function differences(ruleSet, args, env, output) {
  const found = [];
  for (const rule of ruleSet.rules) {
    try {
      for (const value of definitionValues(rule, args, env, output)) {
        if (found.length === 0) {
          found.push({ rule, value });
        } else if (!equal(found[0].value, value)) {
          found.push({ rule, value });
          break;
        }
      }
    } catch (error) {
      if (!(error instanceof RegoError)) throw error;
      break;
    }
    if (found.length > MAX_VALUES) break;
  }
  return found;
}

function throwConflict(ruleSet, args, env, output) {
  const { ctx } = env;
  const { builtinErrors } = ctx;
  const priorErrors = builtinErrors.length;
  // Diagnostic evaluation must leave the query's cache and error list as they were.
  const diagnostic = Env.of(ctx.derive({}));
  let found;
  try {
    found = differences(ruleSet, args, diagnostic, output);
  } finally {
    builtinErrors.length = priorErrors;
  }
  if (ctx.strict && priorErrors > 0) throw builtinErrors[0];
  throw conflictError(ruleSet.path, found);
}

function resolveCall(ruleSet, args, ctx, output) {
  const env = Env.of(ctx);
  const firstOnly = agreesOnResult(ruleSet.rules, env);
  let result;
  for (const rule of ruleSet.rules) {
    for (const value of definitionValues(rule, args, env, output)) {
      if (result === undefined) result = value;
      else if (!equal(result, value)) throwConflict(ruleSet, args, env, output);
      if (firstOnly) break;
    }
    if (firstOnly && result !== undefined) break;
  }
  if (result !== undefined) return result;
  if (ruleSet.default === null) return undefined;
  const fallback = ruleOf('default');
  if (fallback?.value === undefined) notImplemented('L008-default');
  result = fallback.value(ruleSet, ctx);
  return result !== undefined && accepts(output, result) ? result : undefined;
}

/** The distinct value of the function on this tuple of argument values, if defined. */
export function* callFunction(ruleSet, args, env, output = null) {
  const { ctx } = env;
  let cache = ctx.cache.get(ruleSet);
  if (cache === undefined) {
    cache = new Map();
    ctx.cache.set(ruleSet, cache);
  }
  const key = JSON.stringify(args.map(keyOf));
  let value = cache.get(key);
  if (value === undefined) {
    const depth = ctx.fnDepth ?? 0;
    if (depth >= 100) throw regoError(CODES.recursion, `function ${refPathText(ruleSet.path)} is recursive`);
    ctx.fnDepth = depth + 1;
    try {
      value = resolveCall(ruleSet, args, ctx, output);
    } finally {
      ctx.fnDepth = depth;
    }
    if (value !== undefined) cache.set(key, value);
  }
  if (value !== undefined && accepts(output, value)) yield value;
}

defineRule('function', { call: callFunction });
defineNode('ConstrainedFunctionResult', evaluateConstrainedResult);

function* evaluateFunctionCall(node, env, inheritedOutput = null) {
  const ruleSet = treeNodeAt(env.ctx.program.tree, node.target.path)?.rules;
  if (ruleSet?.kind !== 'function') return;
  const arity = ruleSet.rules[0]?.args.length ?? ruleSet.default?.args.length ?? 0;
  const hasOutput = node.args.length === arity + 1;
  if (node.args.length !== arity && !hasOutput) return;
  const inputs = hasOutput ? node.args.slice(0, arity) : node.args;
  const outputTerm = hasOutput ? node.args[arity] : null;
  for (const [args, bound] of evalArgs(inputs, env)) {
    for (const [output, caller] of outputPatterns(outputTerm, bound)) {
      for (const value of ruleOf('function').call(ruleSet, args, caller, output ?? inheritedOutput)) {
        if (output === null) yield [value, caller];
        else for (const matched of unifyTerms(output.pattern, scalar(value), caller)) yield [true, matched];
      }
    }
  }
}

extendNode('Call', (run) => (node, env) => (
  node.target?.kind === 'function' ? evaluateFunctionCall(node, env) : run(node, env)
));
