// Copyright 2016 The OPA Authors. All rights reserved.
// Licensed under Apache-2.0 (see NOTICE.md).
// JavaScript adaptation of the arithmetic builtin behavior in OPA v1.23.0.

import { decimalOf, isInteger, num } from '../core/number.js';
import { builtinError, operandOf, operandTypeError } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { setOf, typeName } from '../core/value.js';
import { SIMPLE_BUILTINS } from '../eval/eval/builtins.js';
import { addFloat, binaryOf, divideFloat, multiplyFloat } from './arith/binary.js';
import { formatFloat } from './arith/format.js';

function integerOf(number) {
  const { sign, digits, exp } = decimalOf(number);
  if (sign === 0) return 0n;
  return BigInt(sign) * BigInt(digits) * 10n ** (exp - BigInt(digits.length));
}

function numeric(a, b, integerOp, floatOp) {
  if (isInteger(a) && isInteger(b)) return num(integerOp(integerOf(a), integerOf(b)));
  return num(formatFloat(floatOp(binaryOf(a), binaryOf(b))));
}

function negate({ negative, mantissa, exponent }) {
  return { negative: !negative, mantissa, exponent };
}

export function add(a, b) {
  return numeric(a, b, (x, y) => x + y, addFloat);
}

export function subtract(a, b) {
  return numeric(a, b, (x, y) => x - y, (x, y) => addFloat(x, negate(y)));
}

export function multiply(a, b) {
  return numeric(a, b, (x, y) => x * y, multiplyFloat);
}

function smallInteger(number) {
  // OPA's division fast path parses the written number as an int32.
  if (!/^-?[0-9]{1,10}$/.test(number.text)) return false;
  const value = Number(number.text);
  return value >= -2147483648 && value <= 2147483647;
}

export function divide(a, b) {
  if (decimalOf(b).sign === 0) throw builtinError('div', 'divide by zero');
  if (smallInteger(a) && smallInteger(b)) {
    const x = BigInt(a.text);
    const y = BigInt(b.text);
    if (x !== 0n && x % y === 0n) return num(x / y);
  }
  return num(formatFloat(divideFloat(binaryOf(a), binaryOf(b))));
}

function remainder(a, b) {
  if (!isInteger(a) || !isInteger(b)) throw builtinError('rem', 'modulo on floating-point number');
  if (decimalOf(b).sign === 0) throw builtinError('rem', 'modulo by zero');
  return num(integerOf(a) % integerOf(b));
}

function minus([a, b]) {
  const left = typeName(a);
  const right = typeName(b);
  if (left === 'number' && right === 'number') return subtract(a, b);
  if (left === 'set' && right === 'set') return setOf(a.values().filter(value => !b.has(value)));
  if (left !== 'number' && left !== 'set') throw operandTypeError('minus', 1, a, 'number', 'set');
  throw operandTypeError('minus', 2, b, right === 'number' ? 'set' : 'number');
}

function defineNumericBuiltin(name, operation) {
  defineArithmetic(name, ([a, b]) => operation(operandOf(name, 1, a, 'number'), operandOf(name, 2, b, 'number')));
}

function defineArithmetic(name, fn) {
  defineBuiltin(name, { fn });
  // The credited evaluator checks this set before dispatching registered builtins.
  SIMPLE_BUILTINS.delete(name);
}

defineNumericBuiltin('plus', add);
defineArithmetic('minus', minus);
defineNumericBuiltin('mul', multiply);
defineNumericBuiltin('div', divide);
defineNumericBuiltin('rem', remainder);
