// The compile pipeline (DESIGN.md "Compile stages"): a program, {modules, query, tree}, goes through each stage of
// STAGES in order. A stage is the registry's `stage` entry of that name; a stage no landed leaf has registered is
// skipped, so the seed compiles with the stages its landed leaves bring and no other. A stage reads the program and
// may rewrite it in place (the rule tree, resolved names, reordered bodies); a stage that finds errors throws one
// RegoError holding all it found, in OPA's order, and the stages after it never run, as OPA's compiler stops at the
// first stage that fails.

import { CODES } from './errors.js';
import { STAGES, stageOf } from './registry.js';

export { STAGES };

function runModules(stage, program) {
  try {
    stage(program);
  } catch (err) {
    const safety = stageOf('safety');
    if (err.code !== CODES.unsafeVar || safety === undefined) throw err;
    // Credited module checking can reject source-order bodies after resolving
    // them. Reorder those bodies and retry so its remaining checks still run.
    safety(program, { keepDeclarations: true });
    stage(program);
  }
}

/** The program of the parsed `modules` (Module nodes, in the order given) and `query` (a body), compiled. */
export function compileProgram(modules, query) {
  const program = { modules, query, tree: null };
  for (const name of STAGES) {
    const stage = stageOf(name);
    if (stage === undefined) continue;
    if (name === 'modules') runModules(stage, program);
    else stage(program);
  }
  return program;
}
