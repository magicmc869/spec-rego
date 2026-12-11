import { operandError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { arrayOf, isArray, isObject, isSet, keyOf, objectOf, setOf, typeName } from '../core/value.js';

const NAME = 'json.remove';

function parsePath(path) {
  if (isArray(path)) return path;
  if (typeof path === 'string') {
    if (path === '') return [];
    return path.replace(/^\/+/, '').split('/').map((segment) => segment.replaceAll('~1', '/').replaceAll('~0', '~'));
  }
  throw operandError(NAME, 2,
    `must be one of {set, array} containing string paths or array of path segments but got ${typeName(path)}`);
}

function pathTree(paths) {
  const root = new Map();
  for (const path of paths) {
    const segments = parsePath(path);
    let branch = root;
    for (let i = 0; i < segments.length; i++) {
      const key = keyOf(segments[i]);
      const child = branch.get(key);
      if (child === null) break;
      // A terminal path supersedes any descendants.
      if (i === segments.length - 1) {
        branch.set(key, null);
      } else {
        if (child === undefined) branch.set(key, new Map());
        branch = branch.get(key);
      }
    }
  }
  return root;
}

function removePaths(value, branch) {
  if (branch === null) return undefined;
  if (branch === undefined || branch.size === 0) return value;

  if (isObject(value)) {
    const entries = [];
    for (const [key, child] of value) {
      const kept = removePaths(child, branch.get(keyOf(key)));
      if (kept !== undefined) entries.push([key, kept]);
    }
    return objectOf(entries);
  }

  if (isArray(value)) {
    const items = [];
    // Look up each original index by its decimal string before compacting the result.
    for (const [index, child] of value.entries()) {
      const kept = removePaths(child, branch.get(keyOf(String(index))));
      if (kept !== undefined) items.push(kept);
    }
    return arrayOf(items);
  }

  if (isSet(value)) {
    const items = [];
    for (const child of value) {
      const kept = removePaths(child, branch.get(keyOf(child)));
      if (kept !== undefined) items.push(kept);
    }
    return setOf(items);
  }

  return value;
}

function jsonRemove([object, paths]) {
  operandOf(NAME, 1, object, 'object');
  operandOf(NAME, 2, paths, 'set', 'array');
  return removePaths(object, pathTree(paths));
}

defineBuiltin(NAME, { fn: jsonRemove });
