// Copyright 2016, 2022 The OPA Authors. All rights reserved.
// Licensed under Apache-2.0 (see NOTICE.md).
// JavaScript adaptation of OPA v1.23.0's parse_bytes.go and parse_units.go.

import { decimalOf, num } from '../core/number.js';
import { builtinError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { binaryOf, multiplyFloat } from './arith/binary.js';

const PARSE = 'units.parse';
const PARSE_BYTES = 'units.parse_bytes';
const PREFIXES = 'kmgtpe';
const MAX_BINARY_EXPONENT = 100000;
const BINARY_PRECISION = 64;
const FRACTION_PLACES = 10;
const FRACTION_SCALE = 10n ** BigInt(FRACTION_PLACES);

// OPA constructs its milli multiplier from the exact float64 value of 0.001.
const MILLI_NUMERATOR = 1152921504606847n;
const MILLI_DENOMINATOR = 1n << 60n;

function lowerRunes(text) {
  // Go maps each rune independently and uses the simple lowercase mapping for İ.
  return Array.from(text, rune => rune === 'İ' ? 'i' : rune.toLowerCase()).join('');
}

function lowerUnitTail(unit) {
  if (unit === '') return unit;
  const first = unit.codePointAt(0);
  if (first < 0x80) return unit[0] + lowerRunes(unit.slice(1));

  // OPA cuts the suffix after its first UTF-8 byte, so each byte of a
  // multibyte first rune becomes a replacement character in the error text.
  const width = first < 0x800 ? 2 : first < 0x10000 ? 3 : 4;
  return '\ufffd'.repeat(width) + lowerRunes(unit.slice(width === 4 ? 2 : 1));
}

function normalizedNumber(amount) {
  const match = /^([+-]?)([0-9]*)(?:\.([0-9]*))?(?:[eE]([+-]?[0-9]+))?$/.exec(amount);
  if (!match) return null;
  const [, sign, whole, fraction = '', exponent] = match;
  if (whole === '' && fraction === '') return null;
  const integer = whole.replace(/^0+/, '') || '0';
  const decimal = fraction === '' ? integer : `${integer}.${fraction}`;
  return num((sign === '-' ? '-' : '') + decimal + (exponent === undefined ? '' : `e${exponent}`));
}

function readQuantity(name, value, bytes) {
  const raw = operandOf(name, 1, value, 'string').replaceAll('"', '');
  const text = bytes ? lowerRunes(raw) : raw;
  const fail = message => { throw builtinError(name, `${name}: ${message}`); };
  if (text.includes(' ')) fail('spaces not allowed in resource strings');

  // An e/E joins the numeric prefix only when followed by a digit or sign.
  // This lets a bare E introduce the exa/exbi suffix.
  const [amount] = /^(?:[0-9.+-]|[eE](?=[0-9+-]))*/.exec(text);
  if (/[eE][+-]?[0-9]{7}/.test(amount)) fail('exponent too large');
  const kind = bytes ? 'byte amount' : 'amount';
  if (amount === '') fail(`no ${kind} provided`);

  const number = normalizedNumber(amount);
  const binary = number === null ? null : binaryOf(number);
  // OPA checks the exponent with the binary mantissa normalized to [0.5, 1).
  if (binary?.mantissa && Math.abs(binary.exponent + BINARY_PRECISION) > MAX_BINARY_EXPONENT) {
    fail('exponent too large');
  }

  const suffix = text.slice(amount.length);
  const unit = bytes ? suffix : lowerUnitTail(suffix);
  const factor = unitFactor(unit, bytes);
  if (factor === null) fail(`${bytes ? 'byte unit' : 'unit'} ${unit} not recognized`);
  if (number === null) fail(`could not parse ${kind} to a number`);
  return { number, binary, factor };
}

function unitFactor(unit, bytes) {
  if (unit === '') return 1n;
  if (!bytes && unit === 'm') return MILLI_NUMERATOR;

  const prefix = unit[0].toLowerCase();
  const rank = PREFIXES.indexOf(prefix) + 1;
  if (rank === 0) return null;
  let tail = unit.slice(1);
  if (bytes && tail.endsWith('b')) tail = tail.slice(0, -1);
  if (tail === 'i') return 1024n ** BigInt(rank);
  return tail === '' ? 1000n ** BigInt(rank) : null;
}

function parseUnits([value]) {
  const { number, factor } = readQuantity(PARSE, value, false);
  const { sign, digits, exp } = decimalOf(number);
  if (sign === 0) return num(0);

  const power = exp - BigInt(digits.length);
  let numerator = BigInt(digits) * factor;
  let denominator = factor === MILLI_NUMERATOR ? MILLI_DENOMINATOR : 1n;
  if (power >= 0n) numerator *= 10n ** power;
  else denominator *= 10n ** -power;

  const minus = sign < 0 ? '-' : '';
  if (numerator % denominator === 0n) return num(minus + (numerator / denominator));

  // FloatString rounds at ten places, with halfway values away from zero.
  const scaled = numerator * FRACTION_SCALE;
  const rounded = (scaled + denominator / 2n) / denominator;
  const fraction = String(rounded % FRACTION_SCALE).padStart(FRACTION_PLACES, '0');
  return num(`${minus}${rounded / FRACTION_SCALE}.${fraction}`);
}

function parseBytes([value]) {
  const { binary, factor } = readQuantity(PARSE_BYTES, value, true);
  const product = multiplyFloat(binary, binaryOf(num(factor)));
  // A right shift of the unsigned magnitude truncates toward zero.
  const magnitude = product.mantissa << BigInt(product.exponent);
  return num(product.negative ? -magnitude : magnitude);
}

defineBuiltin(PARSE, { fn: parseUnits });
defineBuiltin(PARSE_BYTES, { fn: parseBytes });
