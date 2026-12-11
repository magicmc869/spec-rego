import { decimalOf, num, RegoNumber } from '../core/number.js';
import { builtinError, operandError, operandTypeError } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { arrayOf } from '../core/value.js';

function integerOperand(name, position, value) {
  if (!(value instanceof RegoNumber)) throw operandTypeError(name, position, value, 'integer');
  const { sign, digits, exp } = decimalOf(value);
  if (sign === 0) return 0n;

  // OPA accepts integer operands larger than the shared toBigInt digit limit.
  const zeros = exp - BigInt(digits.length);
  if (zeros < 0n) throw operandError(name, position, 'must be integer number but got floating-point number');
  return BigInt(sign) * BigInt(digits) * 10n ** zeros;
}

function range(args, { name }) {
  const start = integerOperand(name, 1, args[0]);
  const end = integerOperand(name, 2, args[1]);
  const step = args.length === 3 ? integerOperand(name, 3, args[2]) : 1n;
  // OPA adds the builtin name to an error message that already contains it.
  if (step <= 0n) throw builtinError(name, `${name}: step must be a positive integer`);

  const ascending = start <= end;
  const increment = ascending ? step : -step;
  const values = [];
  for (let value = start; ascending ? value <= end : value >= end; value += increment) {
    values.push(num(value));
  }
  return arrayOf(values);
}

defineBuiltin('numbers.range', { fn: range });
defineBuiltin('numbers.range_step', { fn: range });
