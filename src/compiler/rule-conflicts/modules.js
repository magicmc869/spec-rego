import { CODES, RegoError } from '../../core/errors.js';
import { compareStrings } from '../../core/value.js';
import { checkDeclarations } from '../modules/calls.js';
import { runChecks } from '../modules/checks.js';

// G01's early conflict check treats all definitions under a ground prefix
// as a single rule kind. On retry the L034 check has already validated them.
function checkedTree(node) {
  const children = new Map([...node.children].map(([key, child]) => [key, checkedTree(child)]));
  const rules = node.rules && { ...node.rules, kinds: new Set() };
  return { ...node, children, rules };
}

// OPA hoists a reference in a rule value before checking the head for
// unsafe variables. Its reference can bind a selector used by that head.
function safetyView(rule) {
  if (rule.value?.kind !== 'Ref' || !rule.ref.path.some(({ kind }) => kind === 'Var')) return rule;
  const expr = { kind: 'Expr', term: rule.value, negated: false, with: [], text: rule.value.text };
  return { ...rule, value: null, body: [...rule.body, expr] };
}

function recheck(program, error, checkRuleConflicts) {
  if (program.tree === null || !(error instanceof RegoError)) throw error;
  const { code, message } = error;
  if (code !== CODES.type && code !== CODES.unsafeVar && code !== CODES.recursion) throw error;
  const legacyConflict = code === CODES.type && message.startsWith('conflicting rules ') && message.endsWith(' found');
  const ordered = program.modules.map((mod, i) => ({ mod, file: `module-${i}.rego` }))
    .sort((a, b) => compareStrings(a.file, b.file)).map(({ mod }) => mod);
  if (legacyConflict) {
    const errors = [];
    checkDeclarations(ordered, [], errors);
    if (errors.length > 0) throw new RegoError(errors);
  }
  checkRuleConflicts(program);
  if (!legacyConflict && code !== CODES.unsafeVar) throw error;
  const checkModules = ordered.map((mod) => ({ ...mod, rules: mod.rules.map(safetyView) }));
  runChecks(checkModules, checkedTree(program.tree), program.query);
}

export function withConflictChecks(compile, checkRuleConflicts) {
  return (program) => {
    try {
      compile(program);
    } catch (error) {
      recheck(program, error, checkRuleConflicts);
    }
  };
}
