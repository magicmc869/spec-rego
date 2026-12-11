import { Env } from '../core/env.js';
import { RegoError, notImplemented } from '../core/errors.js';
import { evalBody, evaluate, first } from '../core/eval.js';
import { defineRule, extendNode, extendStage, ruleOf } from '../core/registry.js';
import { equal } from '../core/value.js';
import { conflictError, MAX_CONFLICT_VALUES } from './complete/conflict.js';
import { extendModules } from './complete/modules.js';
import { extendRef, withDiagnosticDependencies } from './complete/refs.js';

function* ruleValues(rule, env) {
  if (rule.else !== null) {
    const chain = ruleOf('else');
    if (chain?.values === undefined) notImplemented('L017-else');
    yield* chain.values(rule, env, []);
    return;
  }

  for (const bound of evalBody(rule.body, env)) {
    if (rule.value === null) yield true;
    else for (const [value] of evaluate(rule.value, bound)) yield value;
  }
}

function literalTerm(term) {
  switch (term.kind) {
    case 'Scalar': return true;
    case 'ArrayTerm':
    case 'SetTerm': return term.items.every(literalTerm);
    case 'ObjectTerm': return term.entries.every(([key, value]) => literalTerm(key) && literalTerm(value));
    default: return false;
  }
}

function constantHead(rule, env) {
  if (rule.else !== null) return undefined;
  if (rule.value === null) return true;
  if (literalTerm(rule.value)) return first(rule.value, env)?.[0];
  return undefined;
}

function headsAgree(rules, env) {
  if (rules.length === 0) return false;
  const head = constantHead(rules[0], env);
  return head !== undefined && rules.slice(1).every((rule) => {
    const next = constantHead(rule, env);
    return next !== undefined && equal(next, head);
  });
}

function firstDifference(rule, env, found) {
  for (const value of ruleValues(rule, env)) {
    if (found.length === 0) found.push({ rule, value });
    else if (!equal(value, found[0].value)) return { rule, value };
  }
  return undefined;
}

function checkDefinitions(ruleSet, ctx, env) {
  const found = [];
  let errorCount;
  for (const rule of ruleSet.rules) {
    let difference;
    try {
      difference = errorCount === undefined ? firstDifference(rule, env, found)
        : withDiagnosticDependencies(ruleSet, ctx, () => firstDifference(rule, env, found));
    } catch (err) {
      // Once a conflict is known, later evaluation only supplies diagnostic values.
      if (errorCount === undefined || !(err instanceof RegoError)) throw err;
      break;
    }
    if (difference === undefined) continue;
    errorCount ??= ctx.builtinErrors.length;
    found.push(difference);
    if (found.length > MAX_CONFLICT_VALUES) break;
  }
  if (errorCount !== undefined) {
    ctx.builtinErrors.length = errorCount;
    if (ctx.strict && errorCount > 0) throw ctx.builtinErrors[0];
    throw conflictError(ruleSet.path, found);
  }
  return found[0]?.value;
}

function resolveComplete(ruleSet, ctx) {
  const env = Env.of(ctx);
  if (headsAgree(ruleSet.rules, env)) {
    for (const rule of ruleSet.rules) {
      for (const value of ruleValues(rule, env)) return value;
    }
  } else {
    const result = checkDefinitions(ruleSet, ctx, env);
    if (result !== undefined) return result;
  }

  if (ruleSet.default === null) return undefined;
  const fallback = ruleOf('default');
  if (fallback?.value === undefined) notImplemented('L008-default');
  return fallback.value(ruleSet, ctx);
}

function value(ruleSet, ctx) {
  if (ctx.cache.has(ruleSet)) return ctx.cache.get(ruleSet);
  const result = resolveComplete(ruleSet, ctx);
  ctx.cache.set(ruleSet, result);
  return result;
}

defineRule('complete', { value });
extendStage('modules', extendModules);
extendNode('Ref', extendRef);
