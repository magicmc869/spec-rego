// Data resolution follows OPA v1.23.0's v1/topdown/eval.go.
// Copyright The OPA Authors. Licensed under Apache-2.0 (see NOTICE.md).

import { treeNodeAt } from '../../compiler/modules.js';
import { evaluate, first, match } from '../../core/eval.js';
import { num } from '../../core/number.js';
import { ruleOf } from '../../core/registry.js';
import { compare, isObject, isSet, keyOf, objectOf } from '../../core/value.js';
import { baseStep, valueStep, walkWithStep } from '../../eval/eval/lookup.js';
import { objectRuleLookup, ruleSetValue } from '../../eval/eval/rules.js';
import { replace } from './replace.js';

const scopes = new WeakMap();
const scalar = (value) => ({ kind: 'Scalar', text: '', value });

export const hasDocumentScope = (ctx) => scopes.has(ctx.program);

export function withData(parent, changes, entries) {
  const previous = scopes.get(parent.program);
  if (entries.length === 0 && previous !== undefined) return parent.derive(changes);
  let value = previous?.value;
  const paths = [...(previous?.paths ?? [])];
  for (const entry of entries) {
    value = replace(value, entry.path, entry.value);
    paths.push(entry.path);
  }
  // Context derivatives used for rule evaluation also need the same data scope.
  const program = { ...parent.program };
  scopes.set(program, { value, paths });
  return parent.derive({ ...changes, program });
}

function merge(preferred, other) {
  if (preferred === undefined) return other;
  if (!isObject(preferred) || !isObject(other)) return preferred;
  return objectOf([
    ...other,
    ...preferred.entries().map(([key, child]) => [key, merge(child, other.get(key))]),
  ]);
}

function dataRef(path) {
  return { kind: 'Ref', text: '', head: { kind: 'Var', name: 'data', text: 'data' }, path: path.map(scalar) };
}

function covered(paths) {
  return paths.some((path) => path.length === 0);
}

function publicBase(base) {
  if (!base?.has('system')) return base;
  return objectOf(base.entries().filter(([key]) => key !== 'system'));
}

function* valueKeys(value) {
  if (isObject(value)) yield* value.keys();
  else if (isSet(value)) yield* value;
  else if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) yield num(i);
  }
}

function* branchKeys(doc, node) {
  const seen = new Set();
  for (const key of valueKeys(doc)) {
    seen.add(keyOf(key));
    yield key;
  }
  const children = [...(node?.children.values() ?? [])].sort((a, b) => compare(a.key, b.key));
  for (const { key, rules } of children) {
    if (rules?.kind !== 'function' && !seen.has(keyOf(key))) yield key;
  }
}

function virtualExtent(node, env) {
  if (node === undefined) return undefined;
  const entries = [];
  const children = [...node.children.values()].sort((a, b) => compare(a.key, b.key));
  for (const child of children) {
    if (child.rules?.kind === 'function' || (node.path.length === 0 && child.key === 'system')) continue;
    const value = child.rules === null ? virtualExtent(child, env) : first(dataRef(child.path), env)?.[0];
    if (value !== undefined) entries.push([child.key, value]);
  }
  return objectOf(entries);
}

function completeValue(readRef, path, env) {
  for (const [value] of readRef(dataRef(path), env)) return value;
  return undefined;
}

function* virtualRef(state, path, index, env) {
  const { node } = state;
  const rules = node.rules;
  const rule = ruleOf(rules.kind);
  const segment = path[index];
  if (rules.kind === 'object' && segment !== undefined && !free(segment, env)) {
    for (const [key, bound] of evaluate(segment, env)) {
      const value = (rule?.lookup ?? objectRuleLookup)(rules, key, bound.ctx);
      if (value !== undefined) yield* walkWithStep(value, path, index + 1, bound, valueStep);
      else yield* descend(state, path, index, key, bound);
    }
    return;
  }
  // Keep complete rule dependencies on the evaluator's existing trampoline.
  let value = rules.kind === 'complete'
    ? completeValue(state.readRef, node.path, env)
    : (rule?.value ?? ruleSetValue)(rules, env.ctx);
  if (rules.kind === 'object' && node.children.size > 0) value = merge(value, virtualExtent(node, env));
  yield* walkWithStep(value, path, index, env, valueStep);
}

function free(term, env) {
  return term.kind === 'Var' && env.lookup(term.name) === undefined;
}

function* descend(state, path, index, key, env) {
  const paths = state.paths.filter((target) => target[0] === key).map((target) => target.slice(1));
  const masked = state.masked || covered(paths);
  const node = masked || state.node === undefined ? undefined : treeNodeAt(state.node, [key]);
  const base = masked ? undefined : baseStep(state.base, key);
  const value = valueStep(state.value, key);
  yield* walk({ ...state, node, base, value, paths, masked }, path, index + 1, env);
}

function* walk(state, path, index, env) {
  const { node, base, value } = state;
  const rules = node?.rules;
  if (rules != null && rules.kind !== 'function') {
    yield* virtualRef(state, path, index, env);
    return;
  }
  const segment = path[index];
  if (segment === undefined) {
    const result = merge(merge(value, base), rules == null ? virtualExtent(node, env) : undefined);
    if (result !== undefined) yield [result, env];
  } else if (free(segment, env)) {
    const visibleBase = index === 0 ? publicBase(base) : base;
    for (const key of branchKeys(merge(value, visibleBase), node)) {
      for (const bound of match(segment, key, env)) yield* descend(state, path, index, key, bound);
    }
  } else {
    for (const [key, bound] of evaluate(segment, env)) yield* descend(state, path, index, key, bound);
  }
}

export function scopedDataRef(term, env, readRef) {
  const { ctx } = env;
  const scope = scopes.get(ctx.program);
  if (scope === undefined || env.lookup('data') !== undefined) return undefined;
  const masked = covered(scope.paths);
  // The root extent hides the storage system document, but explicit refs can read it.
  const base = masked ? undefined : term.path.length === 0 ? publicBase(ctx.data) : ctx.data;
  return walk({ ...scope, node: ctx.program.tree ?? undefined, base, masked, readRef }, term.path, 0, env);
}
