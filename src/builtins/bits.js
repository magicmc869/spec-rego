import { decimalOf, num, RegoNumber } from '../core/number.js';
import { operandError, operandTypeError } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';

function integerDecimal(name, position, value) {
  if (!(value instanceof RegoNumber)) throw operandTypeError(name, position, value, 'integer');
  const { sign, digits, exp } = decimalOf(value);
  const zeros = exp - BigInt(digits.length);
  if (zeros < 0n) {
    throw operandError(name, position, 'must be integer number but got floating-point number');
  }
  return { sign, digits, zeros };
}

function toInteger({ sign, digits, zeros }) {
  // A previous left shift can produce an integer larger than the shared toBigInt conversion limit.
  return sign === 0 ? 0n : BigInt(sign) * BigInt(digits) * 10n ** zeros;
}

function integerOperand(name, position, value) {
  return toInteger(integerDecimal(name, position, value));
}

function shiftCount(name, position, value) {
  const count = integerDecimal(name, position, value);
  if (count.sign < 0) {
    throw operandError(name, position, 'must be an unsigned integer number but got a negative integer');
  }
  // OPA's linux/amd64 build takes the low 64 bits. A factor of 10^64 already clears them.
  return count.zeros >= 64n ? 0n : BigInt.asUintN(64, toInteger(count));
}

function binary(operation, rightOperand = integerOperand) {
  return ([left, right], { name }) => {
    const a = integerOperand(name, 1, left);
    const b = rightOperand(name, 2, right);
    return num(operation(a, b));
  };
}

defineBuiltin('bits.and', { fn: binary((a, b) => a & b) });
defineBuiltin('bits.or', { fn: binary((a, b) => a | b) });
defineBuiltin('bits.xor', { fn: binary((a, b) => a ^ b) });
defineBuiltin('bits.negate', { fn: ([value], { name }) => num(~integerOperand(name, 1, value)) });
defineBuiltin('bits.lsh', { fn: binary((a, b) => a << b, shiftCount) });
defineBuiltin('bits.rsh', { fn: binary((a, b) => a >> b, shiftCount) });
