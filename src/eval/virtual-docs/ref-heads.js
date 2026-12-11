import { Env } from '../../core/env.js';
import { CODES, regoError } from '../../core/errors.js';
import { evalBody, evaluate } from '../../core/eval.js';
import { equal, isSet, keyOf, objectOf, setOf } from '../../core/value.js';

// A rule can contribute a namespace or assign a whole value at the same path.
// Keep that distinction when combining contributions to a virtual document.
const namespaces = new WeakSet();
const partialSets = new WeakSet();

export function namespace(entries) {
  const value = objectOf(entries);
  namespaces.add(value);
  return value;
}

export function partialSet(value) {
  partialSets.add(value);
  return value;
}

export function exactValue(value) {
  if (namespaces.has(value)) return objectOf(value);
  if (partialSets.has(value)) return setOf(value);
  return value;
}

function keyConflict() {
  return regoError(CODES.evalConflict, 'object keys must be unique');
}

function unionSets(left, right) {
  return partialSet(setOf([...left, ...right]));
}

export function mergeRuleValues(left, right) {
  if (left === undefined) return right;
  if (right === undefined) return left;
  if (namespaces.has(left) && namespaces.has(right)) {
    const entries = left.entries().map(([key, value]) => [key, mergeRuleValues(value, right.get(key))]);
    return namespace([...entries, ...right.entries().filter(([key]) => !left.has(key))]);
  }
  if (isSet(left) && isSet(right) && (partialSets.has(left) || partialSets.has(right))) return unionSets(left, right);
  if (equal(left, right)) return left;
  throw keyConflict();
}

function* suffixValues(path, index, env, requested) {
  if (index === path.length) {
    yield [];
    return;
  }
  for (const [key, next] of evaluate(path[index], env)) {
    if (index < requested.length && !equal(key, requested[index])) continue;
    for (const suffix of suffixValues(path, index + 1, next, requested)) yield [key, ...suffix];
  }
}

function branch() {
  return { children: new Map(), value: undefined };
}

function insert(node, path, value) {
  for (const key of path) {
    if (node.value !== undefined) throw keyConflict();
    const id = keyOf(key);
    if (!node.children.has(id)) node.children.set(id, [key, branch()]);
    node = node.children.get(id)[1];
  }
  if (node.children.size > 0) throw keyConflict();
  node.value = mergeRuleValues(node.value, value);
}

function materialize(node) {
  if (node.value !== undefined) return node.value;
  return namespace([...node.children.values()].map(([key, child]) => [key, materialize(child)]));
}

// The credited tree stops at the first dynamic head segment. Construct the
// virtual branch below that prefix when the ref-head leaf is still a stub.
export function refValue(rules, ctx, requested = []) {
  const result = branch();
  for (const rule of rules.rules) {
    const suffix = rule.ref.path.slice(rule.ref.path.findIndex((term) => term.kind !== 'Scalar'));
    const valueTerm = rule.key ?? rule.value;
    for (const env of evalBody(rule.body, Env.of(ctx))) {
      const values = valueTerm === null ? [[true, env]] : evaluate(valueTerm, env);
      for (const [value, next] of values) {
        const document = rule.key === null ? exactValue(value) : partialSet(setOf([value]));
        for (const path of suffixValues(suffix, 0, next, requested)) insert(result, path, document);
      }
    }
  }
  return materialize(result);
}
