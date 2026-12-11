// The compile pipeline (DESIGN.md "Compile stages"): a program, {modules, query, tree}, goes through each stage of
// STAGES in order. A stage is the registry's `stage` entry of that name; a stage no landed leaf has registered is
// skipped, so the seed compiles with the stages its landed leaves bring and no other. A stage reads the program and
// may rewrite it in place (the rule tree, resolved names, reordered bodies); a stage that finds errors throws one
// RegoError holding all it found, in OPA's order, and the stages after it never run, as OPA's compiler stops at the
// first stage that fails.

import { callEvaluator, hookOf, STAGES, stageOf } from './registry.js';

export { STAGES };

function runStages(program) {
  for (const name of STAGES) {
    const stage = stageOf(name);
    if (stage !== undefined) stage(program);
  }
}

function lowerRuntimeNodes(program) {
  const lowerEvery = hookOf('lower-every');
  const pending = [program.query, program.modules];
  while (pending.length > 0) {
    const node = pending.pop();
    if (node === null || typeof node !== 'object' || node.kind === 'Scalar') continue;
    if (node.kind === 'Expr' && node.negated && callEvaluator(node.term) !== undefined) {
      node.kind = 'NegatedRegisteredCall';
      node.negated = false;
    }
    lowerEvery?.(node);
    for (const child of Object.values(node)) pending.push(child);
  }
}

/** The program of the parsed `modules` (Module nodes, in the order given) and `query` (a body), compiled. */
export function compileProgram(modules, query) {
  const program = { modules, query, tree: null };
  const compileSome = hookOf('some-declarations');
  if (compileSome === undefined) runStages(program);
  else compileSome(program, runStages);
  lowerRuntimeNodes(program);
  return program;
}
