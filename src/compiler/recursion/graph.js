import { compare, compareStrings, equal } from '../../core/value.js';
import { segKey } from '../modules/safety.js';
import { conditions, expand, newBindings, remember } from './bindings.js';
import { expressionNames, nameGenerator, ruleHeadTerms } from './local-names.js';
import { constant, refText, rootOf, scalar, walk } from './terms.js';

function definitions(node, { vertices, lifted }) {
  const heads = [...(node.rules?.rules ?? [])];
  if (node.rules?.default) heads.push(node.rules.default);
  const here = heads.map((rule) => vertices.get(rule)).filter((vertex) => vertex.liftedTo === undefined);
  return here.concat(lifted.get(node) ?? []).sort((a, b) => a.order - b.order);
}

function* possibleTargets(node, graph, path, start = 0) {
  for (const vertex of definitions(node, graph)) {
    const { values } = vertex;
    // Below a variable in a rule head there can still be fixed segments.
    if (path.slice(start).every((key, i) =>
      key === undefined || values[i + start] === undefined || equal(key, values[i + start]))) {
      yield vertex;
    }
  }
  const key = path[start];
  if (key === undefined) {
    for (const child of node.children.values()) yield* possibleTargets(child, graph, path, start + 1);
  } else {
    const child = node.children.get(segKey(key));
    if (child !== undefined) yield* possibleTargets(child, graph, path, start + 1);
  }
}

function* branches(vertex, vertices) {
  for (let part = vertex.rule; part != null; part = part.else) yield vertices.get(part);
}

function* inTreeOrder(node, graph) {
  for (const vertex of definitions(node, graph)) yield* branches(vertex, graph.vertices);
  const children = [...node.children.values()].sort((a, b) => compare(a.key, b.key));
  for (const child of children) yield* inTreeOrder(child, graph);
}

function addRefEdges(graph, vertex, path, bindings) {
  const expanded = expand(path, bindings.known);
  const selected = expanded.length === 1 ? expanded[0] : path;
  for (const ref of expanded) {
    for (const target of possibleTargets(graph.tree, graph, ref.map(constant))) {
      const tests = conditions(path, selected, target.values, vertex.rule, bindings, graph.names);
      const edge = tests?.length === 0 ? null : {
        tests,
        ref: refText('data', path.slice(0, target.values.length), graph.names),
      };
      for (const branch of branches(target, graph.vertices)) {
        if (!vertex.edges.has(branch) || edge === null) vertex.edges.set(branch, edge);
      }
    }
  }
}

function buildEdges(graph, vertex) {
  const { rule } = vertex;
  const head = ruleHeadTerms(rule);
  const bindings = newBindings(head);
  const visit = (node) => {
    if (node.kind === 'Ref' && rootOf(node) === 'data') addRefEdges(graph, vertex, node.path, bindings);
  };
  for (const literal of rule.body) {
    walk([literal], visit);
    remember(literal, bindings);
  }
  walk(head, visit);
}

export function dependencyGraph({ modules, tree }) {
  const vertices = new Map();
  const lifted = new Map();
  const files = modules.map((mod, i) => ({ rules: mod.rules, path: mod.package.path, name: `module-${i}.rego` }));
  files.sort((a, b) => compareStrings(a.name, b.name));
  const allRules = [];
  for (const file of files) {
    for (const rule of file.rules) {
      for (let part = rule; part != null; part = part.else) allRules.push(part);
    }
  }
  const fresh = nameGenerator(allRules);
  const headPart = (term) => term.kind === 'Var' || term.kind === 'Scalar' ? term : { kind: 'Var', name: fresh() };
  for (const file of files) {
    for (const rule of file.rules) {
      const prefix = [...file.path, scalar(rule.ref.head.name)];
      const path = [...prefix, ...rule.ref.path.map(headPart)];
      const values = path.map(constant);
      const name = refText('data', path);
      const liftedTo = liftedNode(tree, values, [...prefix, ...rule.ref.path]);
      for (let part = rule; part != null; part = part.else) {
        vertices.set(part, { name, values, liftedTo, rule: part, order: vertices.size, edges: new Map() });
      }
      if (liftedTo !== undefined) {
        if (!lifted.has(liftedTo)) lifted.set(liftedTo, []);
        lifted.get(liftedTo).push(vertices.get(rule));
      }
    }
  }
  const sourceOrder = [...vertices.values()];
  const graph = { tree, vertices, lifted, names: expressionNames(sourceOrder, fresh) };
  for (const vertex of vertices.values()) buildEdges(graph, vertex);
  return { sourceOrder, treeOrder: () => inTreeOrder(tree, graph) };
}

// OPA lifts non-scalar head segments into locals before it builds its rule tree.
// The shared tree retains them, so keep the projection local to this graph.
function liftedNode(tree, values, originalPath) {
  const firstDynamic = values.indexOf(undefined);
  if (firstDynamic === -1 || constant(originalPath[firstDynamic]) === undefined) return undefined;
  let node = tree;
  for (const key of values.slice(0, firstDynamic)) node = node.children.get(segKey(key));
  return node;
}
