import { treeNodeAt } from '../../compiler/modules.js';
import { evaluate } from '../../core/eval.js';
import { baseStep, valueStep, walkData, walkWithStep } from '../../eval/eval/lookup.js';
import { nestedValue, walkNested } from './nested.js';

const objectBranches = new WeakMap();

function hasObjectRules(node) {
  if (node === undefined) return false;
  if (!objectBranches.has(node)) {
    const hasObject = node.rules === null
      ? [...node.children.values()].some(hasObjectRules)
      : node.rules.kind === 'object';
    objectBranches.set(node, hasObject);
  }
  return objectBranches.get(node);
}

function unbound(term, env) {
  return term.kind === 'Var' && env.lookup(term.name) === undefined;
}

// The credited evaluator uses the rule-set cache when building package extents.
function cacheExtent(node, ctx, objectRule) {
  if (!hasObjectRules(node)) return;
  if (node.rules === null) {
    for (const child of node.children.values()) cacheExtent(child, ctx, objectRule);
  } else if (node.children.size > 0) nestedValue(node, ctx, objectRule);
  else objectRule.value(node.rules, ctx);
}

function usesExtent(node, base, path, idx, env) {
  if (idx === path.length) return true;
  if (base !== undefined || !unbound(path[idx], env)) return false;
  return ![...node.children.values()].some((child) => child.rules === null && child.children.size > 0);
}

function* walkObject(node, base, path, idx, env, objectRule) {
  const term = path[idx];
  if (term === undefined || unbound(term, env)) {
    yield* walkWithStep(objectRule.value(node.rules, env.ctx), path, idx, env, valueStep);
    return;
  }
  for (const [key, next] of evaluate(term, env)) {
    const hit = objectRule.lookup(node.rules, key, next.ctx);
    if (hit !== undefined) yield* walkWithStep(hit, path, idx + 1, next, valueStep);
    else yield* walkObjectChild(node, base, key, path, idx + 1, next, objectRule);
  }
}

function walkObjectChild(node, base, key, path, idx, env, objectRule) {
  return walkObjectRefs(treeNodeAt(node, [key]), baseStep(base, key), path, idx, env, objectRule);
}

function* walkObjectRefs(node, base, path, idx, env, objectRule) {
  if (!hasObjectRules(node)) {
    yield* walkData(path, idx, node, base, env);
  } else if (node.rules !== null) {
    if (node.children.size > 0) yield* walkNested(node, path, idx, env, objectRule);
    else yield* walkObject(node, base, path, idx, env, objectRule);
  } else if (usesExtent(node, base, path, idx, env)) {
    cacheExtent(node, env.ctx, objectRule);
    yield* walkData(path, idx, node, base, env);
  } else if (unbound(path[idx], env)) {
    yield* walkData(path, idx, node, base, env);
  } else {
    for (const [key, next] of evaluate(path[idx], env)) {
      yield* walkObjectChild(node, base, key, path, idx + 1, next, objectRule);
    }
  }
}

// Route only data references that can reach object rules. G01 still owns
// stepping through base documents, ordinary values, and other rule kinds.
export function wrapRef(fallback, objectRule) {
  return (ref, env) => {
    const { head, path } = ref;
    const { tree } = env.ctx.program;
    if (head.kind !== 'Var' || head.name !== 'data' || env.lookup('data') !== undefined) {
      return fallback(ref, env);
    }
    if (!hasObjectRules(tree)) return fallback(ref, env);
    return walkObjectRefs(tree, env.ctx.data, path, 0, env, objectRule);
  };
}
