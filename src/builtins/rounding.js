// Copyright 2016 The OPA Authors. All rights reserved.
// Licensed under Apache-2.0 (see NOTICE.md).
// JavaScript adaptation of the rounding builtin behavior in OPA v1.23.0.

import { num } from '../core/number.js';
import { operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { addFloat, binaryOf, floatIsInteger } from './arith/binary.js';
import { formatFloat } from './arith/format.js';

const HALF = binaryOf(num('0.5'));

function truncate({ negative, mantissa, exponent }) {
  const magnitude = mantissa << BigInt(exponent);
  return negative ? -magnitude : magnitude;
}

function directed(value, upward) {
  const integer = truncate(value);
  if (floatIsInteger(value) || value.negative === upward) return integer;
  return integer + (upward ? 1n : -1n);
}

function unary(operation) {
  return { fn: ([value], { name }) => num(operation(binaryOf(operandOf(name, 1, value, 'number')))) };
}

defineBuiltin('abs', unary(value => formatFloat({ ...value, negative: false })));
defineBuiltin('ceil', unary(value => directed(value, true)));
defineBuiltin('floor', unary(value => directed(value, false)));
// OPA rounds the sum at binary precision before truncating to an integer.
defineBuiltin('round', unary(value => truncate(addFloat(value, { ...HALF, negative: value.negative }))));
