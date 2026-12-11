// Copyright 2016 The OPA Authors. All rights reserved.
// Licensed under Apache-2.0 (see NOTICE.md).
// JavaScript adaptation of the aggregate builtin behavior in OPA v1.23.0.

import { isInteger, num } from '../core/number.js';
import { operandElementError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { typeName } from '../core/value.js';
import { add, multiply } from './arith.js';
import { addFloat, binaryOf, roundEven } from './arith/binary.js';
import { formatFloat } from './arith/format.js';

// OPA seeds the floating product with a float64, so its accumulator has
// 53 bits of precision even though each operand is parsed at 64 bits.
const PRODUCT_PRECISION = 53;

function multiplyProduct(a, b) {
  const negative = a.negative !== b.negative;
  const magnitude = a.mantissa * b.mantissa;
  if (magnitude === 0n) return { negative, mantissa: 0n, exponent: 0 };

  const shift = magnitude.toString(2).length - PRODUCT_PRECISION;
  const divisor = 1n << BigInt(shift);
  const mantissa = roundEven(magnitude / divisor, magnitude % divisor, divisor);
  const exponent = a.exponent + b.exponent + shift;
  if (mantissa === 1n << BigInt(PRODUCT_PRECISION)) {
    return { negative, mantissa: mantissa >> 1n, exponent: exponent + 1 };
  }
  return { negative, mantissa, exponent };
}

function aggregate(identity, integerOp, floatOp) {
  const seed = num(identity);
  const floatSeed = binaryOf(seed);
  return ([operand], { name }) => {
    const collection = operandOf(name, 1, operand, 'set', 'array');
    const values = Array.isArray(collection) ? collection : collection.values();
    let integers = true;
    for (const value of values) {
      if (typeName(value) !== 'number') throw operandElementError(name, 1, collection, value, 'number');
      if (!isInteger(value)) integers = false;
    }
    if (integers) return values.reduce(integerOp, seed);

    // Round each operation in binary and format only the final accumulator.
    const result = values.reduce((acc, value) => floatOp(acc, binaryOf(value)), floatSeed);
    return num(formatFloat(result));
  };
}

defineBuiltin('sum', { fn: aggregate(0, add, addFloat) });
defineBuiltin('product', { fn: aggregate(1, multiply, multiplyProduct) });
