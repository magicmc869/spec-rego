// The compile pipeline (DESIGN.md "Compile stages"): a program, {modules, query, tree}, goes through each stage of
// STAGES in order. A stage is the registry's `stage` entry of that name; a stage no landed leaf has registered is
// skipped, so the seed compiles with the stages its landed leaves bring and no other. A stage reads the program and
// may rewrite it in place (the rule tree, resolved names, reordered bodies); a stage that finds errors throws one
// RegoError holding all it found, in OPA's order, and the stages after it never run, as OPA's compiler stops at the
// first stage that fails.

import { STAGES, ruleOf, stageOf } from './registry.js';

export { STAGES };

// A rule evaluator can prepare its runtime rule set after compile-time checks.
function prepareRuleSets(tree) {
  const pending = [tree];
  while (pending.length > 0) {
    const { children, rules } = pending.pop();
    if (rules !== null) ruleOf(rules.kind)?.prepare?.(rules);
    for (const child of children.values()) pending.push(child);
  }
}

/** The program of the parsed `modules` (Module nodes, in the order given) and `query` (a body), compiled. */
export function compileProgram(modules, query) {
  const program = { modules, query, tree: null };
  for (const name of STAGES) {
    const stage = stageOf(name);
    if (stage !== undefined) stage(program);
  }
  if (program.tree !== null) prepareRuleSets(program.tree);
  return program;
}
