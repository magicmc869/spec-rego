import { CODES, regoError } from '../core/errors.js';
import { evalBody } from '../core/eval.js';
import { defineNode, defineSyntax } from '../core/registry.js';
import { equal, keyOf, objectOf } from '../core/value.js';
import { evalArgs } from '../eval/eval/builtins.js';

function parseObjectComprehension(p, [key, value], open) {
  p.expect('|');
  if (p.at('}')) p.fail('expected an object comprehension body');
  const body = p.parseBody('}');
  return { kind: 'ObjectCompr', key, value, body, text: p.text(open) };
}

// Evaluate computed head terms before reading variables in the projected collections.
function projectTerm(term, computations) {
  switch (term.kind) {
    case 'Scalar':
    case 'Var':
      return () => term;
    case 'ArrayTerm':
    case 'SetTerm':
    case 'RuntimeSetTerm': {
      const items = term.items.map((item) => projectTerm(item, computations));
      return (values) => ({ ...term, items: items.map((item) => item(values)) });
    }
    case 'ObjectTerm': {
      const entries = term.entries.map((pair) => pair.map((item) => projectTerm(item, computations)));
      return (values) => ({ ...term, entries: entries.map((pair) => pair.map((item) => item(values))) });
    }
    default: {
      const index = computations.length;
      computations.push(term);
      return (values) => ({ kind: 'Scalar', value: values[index] });
    }
  }
}

function* projectedEntries(body, key, value, env) {
  const computations = [];
  const projectKey = projectTerm(key, computations);
  const projectValue = projectTerm(value, computations);
  for (const row of evalBody(body, env)) {
    for (const [values, bound] of evalArgs(computations, row)) {
      for (const [pair] of evalArgs([projectKey(values), projectValue(values)], bound)) yield pair;
    }
  }
}

function* evaluateObjectComprehension({ key, value, body }, env) {
  const entries = new Map();
  for (const [entryKey, entryValue] of projectedEntries(body, key, value, env)) {
    const id = keyOf(entryKey);
    const existing = entries.get(id);
    if (existing !== undefined && !equal(existing[1], entryValue)) {
      throw regoError(CODES.evalConflict, 'object keys must be unique');
    }
    // Equal keys retain their original spelling, even when the value is replaced.
    entries.set(id, [existing === undefined ? entryKey : existing[0], entryValue]);
  }
  yield [objectOf(entries.values()), env];
}

defineSyntax('comprehension', 'object', parseObjectComprehension);
defineNode('ObjectCompr', evaluateObjectComprehension);
