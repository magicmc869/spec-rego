import { CODES, RegoError } from '../core/errors.js';
import { defineStage, extendStage } from '../core/registry.js';
import { textOf } from '../core/text.js';
import { compareStrings } from '../core/value.js';
import { checkCalls } from './modules/calls.js';
import { checkRefs } from './modules/refs.js';
import { originNote } from './recursion/bindings.js';
import { dependencyGraph } from './recursion/graph.js';

const errorLimit = 10;

function acyclic(vertices) {
  const complete = new Set();
  const active = new Set();
  function visit(vertex) {
    if (active.has(vertex)) return false;
    if (complete.has(vertex)) return true;
    active.add(vertex);
    for (const target of vertex.edges.keys()) {
      if (!visit(target)) return false;
    }
    active.delete(vertex);
    complete.add(vertex);
    return true;
  }
  return vertices.every(visit);
}

function cycleFrom(start, staticOnly) {
  const visited = new Set([start]);
  const path = [start];
  function visit(vertex) {
    for (const [target, edge] of vertex.edges) {
      if (staticOnly && edge !== null) continue;
      if (target === start) {
        path.push(start);
        return true;
      }
      if (visited.has(target)) continue;
      visited.add(target);
      path.push(target);
      if (visit(target)) return true;
      path.pop();
    }
    return false;
  }
  return visit(start) ? path : null;
}

function describeEdge(edge, from, target, later) {
  const subject = later ? `${edge.ref} in ${from.name}` : edge.ref;
  const fallback = `${subject} could refer to ${target.name}`;
  if (!edge.tests?.length || edge.tests.length > 2) return fallback;

  const rendered = [];
  for (const { term, value, source } of edge.tests) {
    const note = originNote(source, value, term, from.name);
    if (note === undefined) return fallback;
    const condition = `${term} is ${textOf(value)}`;
    rendered.push(note === '' ? condition : `${condition} (${note})`);
  }
  return `${subject} refers to ${target.name} if ${rendered.join(' and ')}`;
}

function cycleMessage(path) {
  const names = path.map((vertex) => vertex.name).join(' -> ');
  const name = path[0].name;
  for (let i = 1; i < path.length; i++) {
    const from = path[i - 1];
    const target = path[i];
    const edge = from.edges.get(target);
    if (edge !== null) {
      return `rule ${name} may be recursive: ${names} (${describeEdge(edge, from, target, i > 1)})`;
    }
  }
  return `rule ${name} is recursive: ${names}`;
}

export function checkRecursion(program) {
  const graph = dependencyGraph(program);
  if (acyclic(graph.sourceOrder)) return;

  const errors = [];
  for (const vertex of graph.treeOrder()) {
    const path = cycleFrom(vertex, true) ?? cycleFrom(vertex, false);
    if (path === null) continue;
    errors.push({ code: CODES.recursion, message: cycleMessage(path), order: vertex.order });
    if (errors.length === errorLimit) break;
  }
  errors.sort((a, b) => a.order - b.order);
  if (errors.length === errorLimit) errors.push({ code: CODES.compile, message: 'error limit reached' });
  throw new RegoError(errors);
}

defineStage('recursion', checkRecursion);

// The credited modules stage also runs a rule-set recursion check. If that
// check stops compilation, replace its result with the per-definition check
// and resume the credited checks that would otherwise have run after it.
function lateModuleErrors({ modules, tree, query }) {
  const ordered = modules.map((mod, index) => ({ mod, file: `module-${index}.rego` }))
    .sort((a, b) => compareStrings(a.file, b.file))
    .map(({ mod }) => mod);
  const errors = [];
  checkCalls(ordered, tree, query, errors, 'kinds');
  if (errors.length === 0) checkRefs(ordered, tree, query, errors);
  return errors;
}

function sameErrors(left, right) {
  return left.length === right.length && left.every(({ code, message }, index) =>
    code === right[index].code && message === right[index].message);
}

extendStage('modules', (compile) => (program) => {
  try {
    compile(program);
  } catch (error) {
    if (!(error instanceof RegoError) || program.tree === null) throw error;
    if (error.code === CODES.recursion) {
      checkRecursion(program);
      const lateErrors = lateModuleErrors(program);
      if (lateErrors.length !== 0) throw new RegoError(lateErrors);
      return;
    }
    // A cycle the credited checker missed still takes precedence over a
    // late type error. Earlier conflicts and invalid call targets keep theirs.
    if (error.code === CODES.type && sameErrors(error.errors, lateModuleErrors(program))) {
      checkRecursion(program);
    }
    throw error;
  }
});
