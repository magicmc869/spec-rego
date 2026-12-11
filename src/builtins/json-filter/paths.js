import { operandError, operandOf } from '../../core/operands.js';
import { isArray, isString, keyOf, typeName } from '../../core/value.js';

function pathSegments(name, path) {
  if (isArray(path)) return path;
  if (!isString(path)) {
    throw operandError(name, 2,
      'must be one of {set, array} containing string paths or array of path segments but got ' + typeName(path));
  }
  if (path === '') return [];
  return path.replace(/^\/+/, '').split('/').map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'));
}

function addPath(tree, segments) {
  if (segments.length === 0) return;
  let node = tree;
  for (const segment of segments.slice(0, -1)) {
    const key = keyOf(segment);
    let child = node.get(key);
    if (child === null) return;
    if (child === undefined) {
      child = new Map();
      node.set(key, child);
    }
    node = child;
  }
  node.set(keyOf(segments.at(-1)), null);
}

// Branches are keyed by Rego value. A null leaf selects the entire subtree.
export function buildPathTree(name, paths) {
  operandOf(name, 2, paths, 'set', 'array');
  const tree = new Map();
  for (const path of paths) addPath(tree, pathSegments(name, path));
  return tree;
}
