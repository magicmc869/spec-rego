import { defineNode, defineStage, stageOf, STAGES } from '../../core/registry.js';
import { setOf } from '../../core/value.js';
import { evalArgs } from '../../eval/eval/builtins.js';

const STAGE = 'lower-set-terms';
const TERM = 'CidrMatchSetTerm';

function* evaluateSet(term, env) {
  for (const [values, bound] of evalArgs(term.items, env)) yield [setOf(values), bound];
}

function lowerSetTerms({ modules, query }) {
  const pending = [modules, query];
  const sets = [];
  let hasMatches = false;
  while (pending.length > 0) {
    const node = pending.pop();
    if (node === null || typeof node !== 'object' || node.kind === 'Scalar') continue;
    if (node.kind === 'SetTerm') sets.push(node);
    if (node.kind === 'Call' && node.target?.name === 'net.cidr_contains_matches') hasMatches = true;
    for (const child of Object.values(node)) pending.push(child);
  }
  // Operands can refer to sets bound in another expression or module.
  if (hasMatches) for (const set of sets) set.kind = TERM;
}

// Use the collection leaf's lowering when its overlay is present.
// The credited evaluator otherwise drops sets with composite members.
if (STAGES.includes(STAGE) && stageOf(STAGE) === undefined) {
  defineNode(TERM, evaluateSet);
  defineStage(STAGE, lowerSetTerms);
}
