import { CODES, RegoError, regoError } from '../../core/errors.js';
import { decimalOf, isInteger } from '../../core/number.js';
import { extendNode } from '../../core/registry.js';
import { holds, isNumber, typeName } from '../../core/value.js';
import { emitResult, evalArgs, evalSimpleBuiltin } from '../../eval/eval/builtins.js';

const active = new WeakSet();

export function* withBuiltinErrors(ctx, values) {
  const alreadyActive = active.has(ctx);
  active.add(ctx);
  try {
    yield* values;
  } finally {
    if (!alreadyActive) active.delete(ctx);
  }
}

function checkedArithmetic(node, env) {
  return active.has(env.ctx) && node.kind === 'Call' && node.target?.kind === 'builtin' &&
    (node.target.name === 'div' || node.target.name === 'rem') && [2, 3].includes(node.args.length);
}

function arithmeticError(name, vals, error) {
  if (name !== 'rem') return error;
  if (!vals.every(isInteger)) return regoError(CODES.evalBuiltin, 'rem: modulo on floating-point number');
  if (decimalOf(vals[1]).sign === 0) return regoError(CODES.evalBuiltin, 'rem: modulo by zero');
  return error;
}

function arithmeticValue(node, vals, env) {
  const name = node.target.name;
  const bad = vals.findIndex((value) => !isNumber(value));
  if (bad !== -1) {
    env.ctx.builtinErrors.push(regoError(CODES.evalType,
      `${name}: operand ${bad + 1} must be number but got ${typeName(vals[bad])}`));
    return undefined;
  }
  const args = vals.map((value) => ({ kind: 'Scalar', value }));
  try {
    for (const [value] of evalSimpleBuiltin({ ...node, args }, name, env)) return value;
    return undefined;
  } catch (error) {
    if (!(error instanceof RegoError) || error.code !== CODES.evalBuiltin) throw error;
    env.ctx.builtinErrors.push(arithmeticError(name, vals, error));
    return undefined;
  }
}

// The G01 arithmetic path throws before it advances to other argument tuples.
// Preserve those choices and collect errors from each tuple as OPA does.
function* arithmetic(node, env) {
  const [lhs, rhs, output = null] = node.args;
  for (const [vals, bound] of evalArgs([lhs, rhs], env)) {
    yield* emitResult(arithmeticValue(node, vals, bound), output, bound);
  }
}

extendNode('Call', (evaluate) => (node, env) =>
  checkedArithmetic(node, env) ? arithmetic(node, env) : evaluate(node, env));

extendNode('Expr', (evaluate) => function* evaluateExpr(node, env) {
  if (!checkedArithmetic(node.term, env)) {
    yield* evaluate(node, env);
    return;
  }
  for (const [value, bound] of arithmetic(node.term, env)) {
    if (holds(value)) yield bound;
  }
});
