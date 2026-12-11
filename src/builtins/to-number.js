// Copyright 2016, 2018 The OPA Authors. All rights reserved.
// Licensed under Apache-2.0 (see NOTICE.md).
// JavaScript implementation of the conversions in OPA v1.23.0.

import { num } from '../core/number.js';
import { operandEnumError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { binaryOf } from './arith/binary.js';
import { parseNumber, originalText, originalHex } from './to-number/parse.js';

const radices = ['2', '8', '10', '16'];
const plainInteger = /^[+-]?\d+$/;
const zeroFraction = /^\d*\.0*$/;

function toNumber([value], { name }) {
  operandOf(name, 1, value, 'null', 'boolean', 'number', 'string');
  if (typeof value === 'string') return parseNumber(name, value);
  if (value === null || typeof value === 'boolean') return num(value === true ? 1 : 0);
  return value;
}

function truncate({ mantissa, exponent, negative }) {
  // A negative BigInt shift shifts right. The nonnegative mantissa
  // therefore truncates toward zero before the sign is applied.
  const magnitude = mantissa << BigInt(exponent);
  return negative ? -magnitude : magnitude;
}

function formatInt([value, base], { name }) {
  operandOf(name, 1, value, 'number');
  operandOf(name, 2, base, 'number');
  const radix = originalText(base);
  if (!radices.includes(radix)) throw operandEnumError(name, 2, ...radices);

  const text = originalText(value);
  if (plainInteger.test(text)) return BigInt(text).toString(Number(radix));
  // The base-ten fast path accepts a zero fraction when Atoi64 can read
  // the spelling. Its 19-byte budget counts the dot and fractional digits.
  const unsigned = text.replace(/^[+-]/, '');
  if (radix === '10' && unsigned.length <= 19 && zeroFraction.test(unsigned)) {
    return BigInt(value.text.split('.')[0]).toString();
  }

  const rounded = originalHex(value) ?? binaryOf(value);
  return truncate(rounded).toString(Number(radix));
}

defineBuiltin('to_number', { fn: toNumber });
defineBuiltin('format_int', { fn: formatInt });
