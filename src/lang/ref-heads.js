import { treeNodeAt } from '../compiler/modules.js';
import { CODES } from '../core/errors.js';
import { evaluate } from '../core/eval.js';
import { defineNode, defineNodeWrapper, defineRule, extendStage } from '../core/registry.js';
import { keyOf } from '../core/value.js';
import { baseStep, valueStep, walkWithStep } from '../eval/eval/lookup.js';
import { compileRefHeads } from './ref-heads/compile.js';
import { entries } from './ref-heads/heads.js';
import { insert, toObject } from './ref-heads/object.js';
import './ref-heads/syntax.js';
import { definitionsOf, includesRefHead } from './ref-heads/tree.js';

const scalar = (value) => ({ kind: 'Scalar', text: '', value });

function collect({ heads }, ctx, scope) {
  const root = new Map();
  try {
    for (const definition of heads) {
      for (const [keys, value] of entries(definition, ctx, scope)) {
        insert(root, keys, value, definition.set);
      }
    }
  } catch (error) {
    if (error.code === CODES.evalConflict && ctx.strict && ctx.builtinErrors.length > 0) throw ctx.builtinErrors[0];
    throw error;
  }
  return toObject(root);
}

function value(ruleSet, ctx) {
  const definitions = definitionsOf(ruleSet);
  if (!ctx.cache.has(definitions)) ctx.cache.set(definitions, collect(definitions, ctx, []));
  return ctx.cache.get(definitions);
}

function scopeOf(path, env) {
  const names = new Map();
  return path.map((term, index) => {
    const key = known(term, env);
    if (key !== undefined) return { key };
    if (names.has(term.name)) return { sameAs: names.get(term.name) };
    names.set(term.name, index);
    return undefined;
  });
}

function scopeKey(scope) {
  return JSON.stringify(scope.map((part) => {
    if (part === undefined) return null;
    return part.sameAs ?? keyOf(part.key);
  }));
}

function scoped(ruleSet, scope, env) {
  const { ctx } = env;
  const definitions = definitionsOf(ruleSet);
  if (ctx.cache.has(definitions) || scope[0] === undefined) return [value(ruleSet, ctx), 0];
  let cache = ctx.cache.get(definitions.lookupCacheKey);
  if (cache === undefined) {
    cache = new Map();
    ctx.cache.set(definitions.lookupCacheKey, cache);
  }

  const gap = scope.findIndex((part) => part?.key === undefined);
  const depth = gap === -1 ? scope.length : gap;
  // A cached enclosing document covers the query even if a more specific entry exists.
  for (let length = 1; length <= depth; length++) {
    const cached = cache.get(scopeKey(scope.slice(0, length)));
    if (cached !== undefined) return [cached, length];
  }

  const id = scopeKey(scope);
  if (cache.has(id)) return [cache.get(id), depth];
  const result = collect(definitions, ctx, scope);
  const projected = scope.slice(0, depth).reduce((value, { key }) => valueStep(value, key), result);
  if (projected !== undefined) cache.set(id, projected);
  return [projected, depth];
}

function known(term, env) {
  if (term.kind === 'Var') return env.lookup(term.name);
  return term.kind === 'Scalar' ? term.value : undefined;
}

function* selectors(path, index, env, resolved) {
  if (index === path.length) {
    yield [resolved, env];
    return;
  }

  const term = path[index];
  if (term.kind === 'Var' || term.kind === 'Scalar') {
    resolved[index] = term;
    yield* selectors(path, index + 1, env, resolved);
    return;
  }
  for (const [key, bound] of evaluate(term, env)) {
    resolved[index] = scalar(key);
    yield* selectors(path, index + 1, bound, resolved);
  }
}

function* query(ruleSet, path, env) {
  const { maxDepth } = definitionsOf(ruleSet);
  for (const [resolved, bound] of selectors(path, 0, env, [])) {
    const scope = scopeOf(resolved.slice(0, maxDepth), bound);
    const [result, depth] = scoped(ruleSet, scope, bound);
    yield* walkWithStep(result, resolved, depth, bound, valueStep);
  }
}

function* resolveSelector(term, index, env) {
  for (const [key, bound] of evaluate(term.path[index], env)) {
    const path = term.path.slice();
    path[index] = scalar(key);
    yield* evaluate({ ...term, path }, bound);
  }
}

function reference(term, env) {
  if (term.head.kind !== 'Var' || term.head.name !== 'data' || env.isBound('data')) return undefined;
  let node = env.ctx.program.tree;
  let base = env.ctx.data;
  for (const [index, segment] of term.path.entries()) {
    if (!includesRefHead(node)) break;
    const key = known(segment, env);
    if (key === undefined) return segment.kind === 'Var' ? undefined : resolveSelector(term, index, env);
    node = treeNodeAt(node, [key]);
    if (node == null || Array.isArray(base)) break;
    base = baseStep(base, key);
    if (definitionsOf(node.rules) !== undefined && base === undefined) {
      return query(node.rules, term.path.slice(index + 1), env);
    }
    if (node.rules !== null) break;
  }
  return undefined;
}

extendStage('modules', compileRefHeads);
defineNodeWrapper('Ref', (fallback) => (term, env) => reference(term, env) ?? fallback(term, env));
defineNode('RefHeadDocument', function* ({ ruleSet }, env) {
  yield [value(ruleSet, env.ctx), env];
});
defineRule('ref', { value });
