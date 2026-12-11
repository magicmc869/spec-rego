import { CODES, RegoError } from '../../core/errors.js';
import { evalLiteral } from '../../core/eval.js';
import { UNIFY } from '../../core/syntax.js';
import { evalArgs } from '../../eval/eval/builtins.js';

function keep(term) {
  return () => term;
}

function isSimple(term) {
  return term.kind === 'Var' || term.kind === 'Scalar';
}

function expand(term, lift, root = false) {
  if (isSimple(term)) return keep(term);
  if (term.kind === 'Ref') {
    const head = isSimple(term.head) ? keep(term.head) : lift(term.head);
    const path = term.path.map((seg) => (isSimple(seg) ? keep(seg) : lift(seg)));
    return (values) => ({ ...term, head: head(values), path: path.map((segment) => segment(values)) });
  }
  if (root && term.kind === 'Call') {
    const unify = term.target?.kind === 'builtin' && term.target.name === UNIFY;
    const args = term.args.map((arg) => (unify ? expand(arg, lift) : isSimple(arg) ? keep(arg) : lift(arg)));
    return (values) => ({ ...term, args: args.map((arg) => arg(values)) });
  }
  return lift(term);
}

function* nonStrict(iterable, env) {
  try {
    yield* iterable;
  } catch (error) {
    if (env.ctx.strict || !(error instanceof RegoError) ||
        (error.code !== CODES.evalBuiltin && error.code !== CODES.evalType)) throw error;
    env.ctx.builtinErrors.push(error);
  }
}

export function operandHolds(operand, env) {
  const answers = nonStrict(evalLiteral(operand, env), env);
  let step = answers.next();
  if (step.done) return false;
  // A later alternative can still report an evaluation error.
  while (!step.done) step = answers.next();
  return true;
}

// OPA evaluates nested operands of a single expression before applying not.
// Unification keeps its direct refs inside not, where an undefined ref fails the match.
export function* operandInstances(operand, env) {
  if (operand.kind !== 'Expr') {
    yield [operand, env];
    return;
  }
  const lifted = [];
  const rebuild = expand(operand.term, (term) => {
    const index = lifted.push(term) - 1;
    return (values) => ({ kind: 'Scalar', text: term.text, value: values[index] });
  }, true);
  for (const [values, prepared] of nonStrict(evalArgs(lifted, env), env)) {
    yield [{ ...operand, term: rebuild(values) }, prepared];
  }
}
