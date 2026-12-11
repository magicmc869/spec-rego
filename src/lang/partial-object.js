import { Env } from '../core/env.js';
import { CODES, regoError } from '../core/errors.js';
import { evalBody, evaluate, match } from '../core/eval.js';
import { defineNodeWrapper, defineRule } from '../core/registry.js';
import { equal, keyOf, objectOf } from '../core/value.js';
import { bodyFor } from './partial-object/body.js';
import { prepare } from './partial-object/head.js';
import { wrapRef } from './partial-object/references.js';

const LOOKUPS = Symbol('partial object lookups');

function* headValues(term, env) {
  if (term === null) yield [true, env];
  else yield* evaluate(term, env);
}

function* entries(rule, ctx, requestedKey) {
  const env = Env.of(ctx);
  // Prepared computed keys have a local binding, so a scoped read can
  // reject other keys before evaluating any later head expressions.
  const initial = requestedKey === undefined ? [env] : match(rule.key, requestedKey, env);
  const body = bodyFor(rule);

  for (const start of initial) {
    for (const bound of evalBody(body, start)) {
      for (const [key, next] of evaluate(rule.key, bound)) {
        for (const [value] of headValues(rule.value, next)) yield [key, value];
      }
    }
  }
}

function collect(ruleSet, ctx, requestedKey) {
  const pairs = new Map();
  for (const rule of ruleSet.rules) {
    for (const [key, value] of entries(rule, ctx, requestedKey)) {
      const id = keyOf(key);
      const previous = pairs.get(id);
      if (previous === undefined) pairs.set(id, [key, value]);
      else if (!equal(previous[1], value)) {
        throw regoError(CODES.evalConflict, 'object keys must be unique');
      }
    }
  }
  return pairs;
}

function lookupCache(ruleSet, ctx) {
  if (!ctx.cache.has(LOOKUPS)) ctx.cache.set(LOOKUPS, new Map());
  const cache = ctx.cache.get(LOOKUPS);
  if (!cache.has(ruleSet)) cache.set(ruleSet, new Map());
  return cache.get(ruleSet);
}

function value(ruleSet, ctx) {
  if (!ctx.cache.has(ruleSet)) {
    ctx.cache.set(ruleSet, objectOf(collect(ruleSet, ctx).values()));
  }
  return ctx.cache.get(ruleSet);
}

function lookup(ruleSet, key, ctx) {
  if (ctx.cache.has(ruleSet)) return ctx.cache.get(ruleSet).get(key);

  const cache = lookupCache(ruleSet, ctx);
  const id = keyOf(key);
  if (cache.has(id)) return cache.get(id);
  const result = collect(ruleSet, ctx, key).get(id)?.[1];
  // A later query segment can spell the same key differently and succeed
  // where the first spelling failed (for example, 1 after 1e0 as an index).
  if (result !== undefined) cache.set(id, result);
  return result;
}

const objectRule = { prepare, value, lookup, collect };
defineRule('object', objectRule);
defineNodeWrapper('Ref', (fallback) => wrapRef(fallback, objectRule));
