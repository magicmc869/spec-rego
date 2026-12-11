import { defineNode, defineStage, defineSyntax } from '../core/registry.js';
import { arrayOf, objectOf, setOf } from '../core/value.js';
import { evalArgs } from '../eval/eval/builtins.js';
import { parseArray, parseBrace, parseEmptySet } from './collections/parse.js';

const RUNTIME_SET = 'RuntimeSetTerm';

function* evaluateArray(term, env) {
  for (const [values, bound] of evalArgs(term.items, env)) yield [arrayOf(values), bound];
}

function* evaluateSet(term, env) {
  for (const [values, bound] of evalArgs(term.items, env)) yield [setOf(values), bound];
}

function* evaluateObject(term, env) {
  for (const [values, bound] of evalArgs(term.entries.flat(), env)) {
    const entries = term.entries.map((_, i) => [values[2 * i], values[2 * i + 1]]);
    yield [objectOf(entries), bound];
  }
}

// The credited evaluator intercepts SetTerm and drops composite members.
// Preserve SetTerm through compiler checks before selecting its evaluator.
function lowerSetTerms({ modules, query }) {
  const pending = [modules, query];
  const seen = new WeakSet();
  while (pending.length > 0) {
    const node = pending.pop();
    if (node === null || typeof node !== 'object' || seen.has(node)) continue;
    seen.add(node);
    if (node.kind === 'Scalar') continue;
    if (node.kind === 'SetTerm') node.kind = RUNTIME_SET;
    for (const child of Object.values(node)) pending.push(child);
  }
}

defineSyntax('term', '[', parseArray);
defineSyntax('term', '{', parseBrace);
defineSyntax('term', 'set()', parseEmptySet);
defineNode('ArrayTerm', evaluateArray);
defineNode('ObjectTerm', evaluateObject);
defineNode('SetTerm', evaluateSet);
defineNode(RUNTIME_SET, evaluateSet);
defineStage('lower-set-terms', lowerSetTerms);
