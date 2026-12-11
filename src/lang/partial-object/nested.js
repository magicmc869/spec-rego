import { CODES, regoError } from '../../core/errors.js';
import { evaluate } from '../../core/eval.js';
import { equal, keyOf, objectOf } from '../../core/value.js';
import { valueStep, walkWithStep } from '../../eval/eval/lookup.js';
import { nodeDocument } from '../../eval/eval/rules.js';

const depths = new WeakMap();
const SCOPED = Symbol('nested partial object lookups');

function scopeDepth(node) {
  if (!depths.has(node)) {
    let depth = node.rules?.kind === 'object' ? 1 : 0;
    for (const child of node.children.values()) depth = Math.max(depth, 1 + scopeDepth(child));
    depths.set(node, depth);
  }
  return depths.get(node);
}

function keyConflict() {
  throw regoError(CODES.evalConflict, 'object keys must be unique');
}

function documentOf(entries) {
  return objectOf([...entries.values()].map(({ key, value, children }) =>
    [key, children === undefined ? value : documentOf(children)]));
}

function descend(entries, key) {
  const id = keyOf(key);
  let entry = entries.get(id);
  if (entry === undefined) {
    entry = { key, children: new Map() };
    entries.set(id, entry);
  } else if (entry.children === undefined) keyConflict();
  return entry.children;
}

// Keep rule values distinct from objects built by writing into descendant
// paths, even when a rule value is itself an object.
function insert(entries, path, value) {
  for (const key of path.slice(0, -1)) entries = descend(entries, key);
  const key = path.at(-1);
  const id = keyOf(key);
  const prior = entries.get(id);
  if (prior === undefined) entries.set(id, { key, value });
  else if (!equal(prior.children === undefined ? prior.value : documentOf(prior.children), value)) keyConflict();
}

function* contributions(node, scope, prefix, bindings, ctx, objectRule) {
  const term = scope[prefix.length];
  const variable = term?.kind === 'Var' ? term.name : undefined;
  const requested = term?.kind === 'Scalar' ? term.value : bindings.get(variable);
  if (node.rules?.kind === 'object') {
    const pairs = objectRule.collect(node.rules, ctx, requested);
    for (const [key, value] of pairs.values()) yield [[...prefix, key], value];
  } else if (node.rules !== null) {
    const value = nodeDocument(node, ctx);
    if (value !== undefined) yield [prefix, value];
  }

  for (const child of node.children.values()) {
    if (requested !== undefined && !equal(requested, child.key)) continue;
    const next = variable !== undefined && requested === undefined
      ? new Map(bindings).set(variable, child.key)
      : bindings;
    yield* contributions(child, scope, [...prefix, child.key], next, ctx, objectRule);
  }
}

function collectDocument(node, scope, ctx, objectRule) {
  const entries = new Map();
  for (const [path, value] of contributions(node, scope, [], new Map(), ctx, objectRule)) {
    insert(entries, path, value);
  }
  return documentOf(entries);
}

export function nestedValue(node, ctx, objectRule) {
  if (!ctx.cache.has(node.rules)) ctx.cache.set(node.rules, collectDocument(node, [], ctx, objectRule));
  return ctx.cache.get(node.rules);
}

// Only the part of the reference that overlaps rule heads limits which
// entries may be written. A suffix beyond a head reads its finished value.
function* groundScope(path, idx, end, env, fixed, hasFreeKey = false) {
  if (idx === end) {
    yield [fixed, env];
    return;
  }
  const term = path[idx];
  if (term.kind === 'Scalar') {
    yield* groundScope(path, idx + 1, end, env, [...fixed, term], hasFreeKey);
  } else if (term.kind === 'Var' ? !env.isBound(term.name) : hasFreeKey) {
    yield* groundScope(path, idx + 1, end, env, [...fixed, term], true);
  } else {
    for (const [key, next] of evaluate(term, env)) {
      const scalar = { kind: 'Scalar', text: term.text, value: key };
      yield* groundScope(path, idx + 1, end, next, [...fixed, scalar], hasFreeKey);
    }
  }
}

function scopeCache(node, ctx) {
  if (!ctx.cache.has(SCOPED)) ctx.cache.set(SCOPED, new Map());
  const cache = ctx.cache.get(SCOPED);
  if (!cache.has(node)) cache.set(node, new Map());
  return cache.get(node);
}

function scopedValue(node, scope, ctx, objectRule) {
  const cache = scopeCache(node, ctx);
  const keys = [];
  let id;
  for (const term of scope) {
    if (term.kind !== 'Scalar') break;
    keys.push(keyOf(term.value));
    id = JSON.stringify(keys);
    if (cache.has(id)) return cache.get(id);
  }
  const value = collectDocument(node, scope, ctx, objectRule);
  if (keys.length === scope.length) {
    let found = value;
    for (const term of scope) {
      found = valueStep(found, term.value);
      if (found === undefined) return value;
    }
    cache.set(id, value);
  }
  return value;
}

export function* walkNested(node, path, idx, env, objectRule) {
  const { ctx } = env;
  const term = path[idx];
  if (ctx.cache.has(node.rules) || term === undefined || (term.kind === 'Var' && !env.isBound(term.name))) {
    yield* walkWithStep(nestedValue(node, ctx, objectRule), path, idx, env, valueStep);
    return;
  }
  const end = Math.min(path.length, idx + scopeDepth(node));
  for (const [scope, next] of groundScope(path, idx, end, env, [])) {
    const nested = scopedValue(node, scope, ctx, objectRule);
    yield* walkWithStep(nested, [...scope, ...path.slice(end)], 0, next, valueStep);
  }
}
