import { writtenKey } from '../compiler/modules.js';
import { NOT_IMPLEMENTED, RegoError } from '../core/errors.js';
import { evaluate } from '../core/eval.js';
import { defineHook, defineNodeWrapper, hookOf, ruleOf } from '../core/registry.js';
import { compare, isObject, keyOf, objectOf } from '../core/value.js';
import { baseStep, valueStep, walkWithStep } from './eval/lookup.js';
import { objectRuleLookup } from './eval/rules.js';
import { exactValue, mergeRuleValues, namespace, partialSet, refValue } from './virtual-docs/ref-heads.js';
import { documentRuleValue } from './virtual-docs/rules.js';

function documentChildren(node) {
  return [...node.children.values()]
    .filter((child) => child.rules?.kind !== 'function')
    .sort((a, b) => compare(a.key, b.key));
}

function addEntry(entries, key, value) {
  const id = keyOf(key);
  const previous = entries.get(id);
  if (previous === undefined) {
    entries.set(id, [key, value]);
    return true;
  }

  // Tree keys can have different spellings and still be equal object keys.
  // OPA combines the two objects at such a key, retaining the first spelling.
  const [originalKey, originalValue] = previous;
  if (!isObject(originalValue) || !isObject(value)) return false;
  const merged = new Map(originalValue.entries().map(([k, v]) => [keyOf(k), [k, v]]));
  for (const [k, v] of value) {
    if (!addEntry(merged, k, v)) return false;
  }
  entries.set(id, [originalKey, objectOf(merged.values())]);
  return true;
}

function extent(node, ctx) {
  if (ctx.cache.has(node)) return ctx.cache.get(node);

  const entries = new Map();
  let mergeable = true;
  for (const child of documentChildren(node)) {
    // The root extent hides system, but a reference can enumerate a virtual system package.
    if (node.path.length === 0 && child.key === 'system') continue;
    const value = virtualDocument(child, ctx);
    if (mergeable && value !== undefined) mergeable = addEntry(entries, child.key, value);
  }

  const value = mergeable ? namespace(entries.values()) : undefined;
  ctx.cache.set(node, value);
  return value;
}

defineHook('extent', extent);

function isPartial(rules) {
  return rules?.kind === 'object' || rules?.kind === 'ref';
}

function virtualDocument(node, ctx) {
  if (node.rules === null) return hookOf('extent')(node, ctx);
  const value = documentRuleValue(node.rules, ctx);
  if (node.rules.kind === 'set') return partialSet(value);
  if (!isPartial(node.rules)) return exactValue(value);
  if (node.children.size === 0) return value;
  return mergeRuleValues(namespace(value), hookOf('extent')(node, ctx));
}

function partialLookup(rules, key, ctx) {
  const handler = ruleOf(rules.kind);
  if (rules.kind === 'object') return (handler?.lookup ?? objectRuleLookup)(rules, key, ctx);
  return documentRuleValue(rules, ctx)?.get(key);
}

function mergeBase(base, virtual) {
  if (base === undefined) return virtual;
  if (!isObject(base) || !isObject(virtual)) return base;
  const pairs = [...base, ...virtual.entries().map(([key, value]) => [key, mergeBase(base.get(key), value)])];
  return objectOf(pairs);
}

function namespaceDocument(node, base, ctx) {
  if (base === undefined || (isObject(base) && base.size === 0)) return virtualDocument(node, ctx);
  const merge = hookOf('merge');
  if (merge !== undefined) {
    try {
      return merge(base, node, ctx);
    } catch (error) {
      if (!(error instanceof RegoError) || error.message !== `${NOT_IMPLEMENTED}L020-base-virtual`) throw error;
    }
  }
  const visibleBase = node.path.length === 0 ? objectOf(base.entries().filter(([key]) => key !== 'system')) : base;
  return mergeBase(visibleBase, virtualDocument(node, ctx));
}

function unbound(term, env) {
  return term.kind === 'Var' && !env.isBound(term.name);
}

function* selectedKeys(path, index, env, keys) {
  const term = path[index];
  if (term === undefined || unbound(term, env)) {
    yield [keys, env];
    return;
  }
  for (const [key, next] of evaluate(term, env)) yield* selectedKeys(path, index + 1, next, [...keys, key]);
}

function selectedDocument(node, keys, index, ctx) {
  if (node === undefined) return undefined;
  if (index === keys.length || node.rules !== null) return virtualDocument(node, ctx);
  const key = keys[index];
  const value = selectedDocument(node.children.get(writtenKey(key)), keys, index + 1, ctx);
  return namespace(value === undefined ? [] : [[key, value]]);
}

function* walkRefHeadChild(rules, child, base, key, path, index, env) {
  for (const [keys, next] of selectedKeys(path, index, env, [key])) {
    const value = refValue(rules, next.ctx, keys).get(key);
    const suffix = keys.slice(1).map((value) => ({ kind: 'Scalar', value }));
    const remaining = [...suffix, ...path.slice(index + suffix.length)];
    if (value === undefined) {
      yield* walkVirtual(child, base, remaining, 0, next);
    } else {
      const staticValue = selectedDocument(child, keys, 1, next.ctx);
      yield* walkWithStep(mergeRuleValues(value, staticValue), remaining, 0, next, valueStep);
    }
  }
}

function* walkChild(node, base, key, path, next, env) {
  const child = node.children.get(writtenKey(key));
  const baseChild = baseStep(base, key);
  if (node.rules?.kind === 'ref' && ruleOf('ref')?.value === undefined) {
    yield* walkRefHeadChild(node.rules, child, baseChild, key, path, next, env);
    return;
  }
  if (isPartial(node.rules)) {
    const value = partialLookup(node.rules, key, env.ctx);
    if (value !== undefined) {
      const staticValue = child === undefined ? undefined : virtualDocument(child, env.ctx);
      const entry = node.rules.kind === 'object' ? exactValue(value) : value;
      yield* walkWithStep(mergeRuleValues(entry, staticValue), path, next, env, valueStep);
      return;
    }
  }
  yield* walkVirtual(child, baseChild, path, next, env);
}

function* walkVariable(node, base, path, index, env) {
  const term = path[index];
  if (isPartial(node.rules)) {
    yield* walkWithStep(virtualDocument(node, env.ctx), path, index, env, valueStep);
    return;
  }
  const keys = new Map(documentChildren(node).map(({ key }) => [writtenKey(key), key]));
  for (const [, bound] of walkWithStep(base, [term], 0, env, baseStep)) {
    const key = bound.lookup(term.name);
    if (node.path.length !== 0 || key !== 'system') keys.set(writtenKey(key), key);
  }
  for (const key of [...keys.values()].sort(compare)) {
    yield* walkChild(node, base, key, path, index + 1, env.bind(term.name, key));
  }
}

function* walkVirtual(node, base, path, index, env) {
  if (node === undefined) {
    yield* walkWithStep(base, path, index, env, baseStep);
    return;
  }
  const term = path[index];
  if (term === undefined || (node.rules !== null && !isPartial(node.rules))) {
    const value = node.rules === null ? namespaceDocument(node, base, env.ctx) : virtualDocument(node, env.ctx);
    yield* walkWithStep(value, path, index, env, valueStep);
  } else if (unbound(term, env)) {
    yield* walkVariable(node, base, path, index, env);
  } else {
    for (const [key, next] of evaluate(term, env)) yield* walkChild(node, base, key, path, index + 1, next);
  }
}

defineNodeWrapper('Ref', (fallback) => (ref, env) => {
  const { head, path } = ref;
  const { program, data } = env.ctx;
  if (head.kind === 'Var' && head.name === 'data' && !env.isBound('data') && program.tree) {
    return walkVirtual(program.tree, data, path, 0, env);
  }
  return fallback(ref, env);
});
