import { operandError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { arrayOf, isArray, isSet, keyOf, setOf, typeName } from '../core/value.js';

function graphOperands(name, [graph, roots]) {
  operandOf(name, 1, graph, 'object');
  if (!isArray(roots) && !isSet(roots)) {
    throw operandError(name, 2, `must be {array, set} but got ${typeName(roots)}`);
  }
  return [graph, roots];
}

function neighborsOf(edges) {
  if (isArray(edges)) return edges;
  return isSet(edges) ? edges.values() : [];
}

function reachable(args, { name }) {
  const [graph, roots] = graphOperands(name, args);
  const queue = [...roots];
  const reached = new Map();
  for (let index = 0; index < queue.length; index += 1) {
    const node = queue[index];
    const key = keyOf(node);
    const edges = graph.get(node);
    if (edges === undefined || reached.has(key)) continue;
    reached.set(key, node);
    for (const neighbor of neighborsOf(edges)) queue.push(neighbor);
  }
  return setOf(reached.values());
}

function collectPaths(graph, root, edges, paths) {
  const path = [root];
  const rootKey = keyOf(root);
  const active = new Set();
  const stack = [{ neighbors: neighborsOf(edges), next: 0 }];

  while (stack.length > 0) {
    const frame = stack.at(-1);
    if (frame.next === frame.neighbors.length) {
      if (frame.next === 0) paths.push(arrayOf(path));
      active.delete(keyOf(path.pop()));
      stack.pop();
      continue;
    }

    const neighbor = frame.neighbors[frame.next++];
    const key = keyOf(neighbor);
    const nextEdges = graph.get(neighbor);
    // OPA traverses the first edge even for a self-loop at the root.
    const repeats = stack.length > 1 && (key === rootKey || active.has(key));
    if (nextEdges === undefined || repeats) {
      paths.push(arrayOf(path));
      continue;
    }

    path.push(neighbor);
    active.add(key);
    stack.push({ neighbors: neighborsOf(nextEdges), next: 0 });
  }
}

function reachablePaths(args, { name }) {
  const [graph, roots] = graphOperands(name, args);
  const paths = [];
  for (const root of setOf(roots)) {
    const edges = graph.get(root);
    if (edges !== undefined) collectPaths(graph, root, edges, paths);
  }
  return setOf(paths);
}

defineBuiltin('graph.reachable', { fn: reachable });
defineBuiltin('graph.reachable_paths', { fn: reachablePaths });
