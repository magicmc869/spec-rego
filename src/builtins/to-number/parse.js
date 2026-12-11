// Copyright 2016, 2018 The OPA Authors. All rights reserved.
// Licensed under Apache-2.0 (see NOTICE.md).
// String conversion follows OPA v1.23.0's strconv and ast.NumberChecked paths.

import { isNumberText, num } from '../../core/number.js';
import { builtinError, operandTypeError } from '../../core/operands.js';
import { textOf } from '../../core/text.js';
import { binaryOf, roundEven } from '../arith/binary.js';

const digits = '\\d(?:_?\\d)*';
const hexDigits = '[a-f0-9](?:_?[a-f0-9])*';
const decimal = new RegExp(`^([+-]?)(?:(${digits})(?:\\.(${digits})?)?|\\.(${digits}))(?:e([+-]?${digits}))?$`, 'i');
const hex = new RegExp(`^([+-]?)0x(?:(?:_?(${hexDigits}))(?:\\.(${hexDigits})?)?|\\.(${hexDigits}))p([+-]?${digits})$`, 'i');
// Go's simple lowercase mapping turns the dotted capital I into ASCII i.
const nonFinite = /^[+-]*(?:[iİ]nf(?:[iİ]n[iİ]ty)?|nan)$/i;
const extended = new WeakMap();
const maxBinaryExponent = 100000;
const minBigFloatExponent = -(2 ** 31);
const maxBigFloatExponent = 2 ** 31 - 1;
const maxRationalBinaryScale = 10000000n;

export function originalText(value) {
  return extended.get(value)?.text ?? value.text;
}

export function originalHex(value) {
  return extended.get(value)?.rounded;
}

function parseFloatError(name, text, reason) {
  return builtinError(name, `strconv.ParseFloat: parsing ${textOf(text)}: ${reason}`);
}

function float64Exponent(text) {
  // strconv stops accumulating exponent digits once the magnitude reaches 10000.
  const magnitude = Number(text.replace(/^[+-]?0*/, '').slice(0, 5));
  return text.startsWith('-') ? -magnitude : magnitude;
}

function remember(value, text, rounded) {
  extended.set(value, { text, rounded });
  return value;
}

function mantissaLength(value) {
  return value === 0n ? 0 : value.toString(2).length;
}

function checkExponent(name, coefficient, scale, explicitExponent) {
  const initialExponent = BigInt.asIntN(64, BigInt(mantissaLength(coefficient)) + scale);
  if (explicitExponent !== BigInt.asIntN(64, explicitExponent) ||
      (coefficient !== 0n && (initialExponent < minBigFloatExponent || initialExponent > maxBigFloatExponent))) {
    throw builtinError(name, 'invalid number: invalid float');
  }
}

function decimalValue(name, text, parts) {
  const [sign, whole = '0', fraction, fractionOnly, exp] = parts;
  const integer = whole.replace(/^0+(?=\d)/, '');
  const decimals = fraction ?? fractionOnly;
  const dot = decimals !== undefined || text.includes('.') ? `.${decimals ?? '0'}` : '';
  const significand = `${sign === '-' ? '-' : ''}${integer}${dot}`;
  const normalized = exp === undefined ? significand : `${significand}e${exp}`;
  const float64Text = exp === undefined ? significand : `${significand}e${float64Exponent(exp)}`;
  if (!Number.isFinite(Number(float64Text))) throw parseFloatError(name, text, 'value out of range');
  const value = num(isNumberText(text) ? text : normalized);
  if (exp !== undefined) checkDecimalRange(name, text, whole, decimals ?? '', exp, value);
  return value.text === text ? value : remember(value, text);
}

function checkDecimalRange(name, text, whole, decimals, exp, value) {
  const explicitExponent = BigInt(exp);
  const marker = text.search(/[eE]/);
  const absolute = explicitExponent < 0n ? -explicitExponent : explicitExponent;
  // OPA skips the big.Float parse when its decimal exponent bound fits
  // in a small range. The bound itself uses signed machine integers.
  if (!text.slice(marker + 1).includes('_') &&
      explicitExponent === BigInt.asIntN(64, explicitExponent) &&
      BigInt.asIntN(64, BigInt(marker) + absolute) <= BigInt(maxBinaryExponent / 4)) return;

  const coefficient = BigInt(whole + decimals);
  checkExponent(name, coefficient, explicitExponent - BigInt(decimals.length), explicitExponent);
  if (coefficient === 0n) return;
  const { mantissa, exponent } = binaryOf(value);
  const binaryExponent = mantissaLength(mantissa) + exponent;
  if (binaryExponent >= minBigFloatExponent && Math.abs(binaryExponent) > maxBinaryExponent) {
    throw builtinError(name, 'invalid number: number too big');
  }
}

function roundHex(mantissa, exponent, negative) {
  const shift = BigInt(mantissaLength(mantissa) - 64);
  if (shift <= 0n) return { mantissa, exponent, negative };
  const divisor = 1n << shift;
  const rounded = roundEven(mantissa / divisor, mantissa % divisor, divisor);
  return { mantissa: rounded, exponent: exponent + shift, negative };
}

function overflowsFloat64(mantissa, scale) {
  if (mantissa === 0n) return false;
  const exponent = BigInt(mantissaLength(mantissa)) + scale;
  if (exponent !== 1024n) return exponent > 1024n;
  // Halfway from the largest finite float64 to 2^1024 rounds up.
  const midpoint = (1n << 54n) - 1n;
  return scale >= 970n ? (mantissa << (scale - 970n)) >= midpoint : mantissa >= (midpoint << (970n - scale));
}

function checkHexExponent(name, text, mantissa, exponent, explicitExponent, rounded) {
  // NumberChecked looks for an 'e' even when it is a hexadecimal digit.
  if (/[eE]/.test(text)) {
    checkExponent(name, mantissa, exponent, explicitExponent);
    if (mantissa !== 0n &&
        BigInt(mantissaLength(rounded.mantissa)) + rounded.exponent < -BigInt(maxBinaryExponent)) {
      throw builtinError(name, 'invalid number: number too big');
    }
  }
}

function hexValue(name, text, parts) {
  const [sign, whole = '0', fraction, fractionOnly, exp] = parts;
  const decimals = fraction ?? fractionOnly ?? '';
  const mantissa = BigInt(`0x${whole}${decimals}`);
  const explicitExponent = BigInt(exp);
  const fractionScale = 4n * BigInt(decimals.length);
  if (overflowsFloat64(mantissa, BigInt(float64Exponent(exp)) - fractionScale)) {
    throw parseFloatError(name, text, 'value out of range');
  }
  let exponent = explicitExponent - fractionScale;
  const negative = sign === '-';
  const rounded = roundHex(mantissa, exponent, negative);
  checkHexExponent(name, text, mantissa, exponent, explicitExponent, rounded);
  if (mantissa === 0n) return remember(num(negative ? '-0' : '0'), text, rounded);
  if (exponent >= 0n) return remember(num((negative ? -mantissa : mantissa) << exponent), text, rounded);

  // Convert the dyadic rational to a finite decimal for Rego's number representation.
  const trailingZeros = BigInt(mantissa.toString(2).match(/0*$/)[0].length);
  const removable = trailingZeros < -exponent ? trailingZeros : -exponent;
  exponent += removable;
  // Go cannot compare nonzero hex values beyond its big.Rat scale limit.
  // Keep the binary value for format_int, which only needs its integer part.
  if (exponent < -maxRationalBinaryScale) return remember(num(negative ? '-0' : '0'), text, rounded);
  const coefficient = (mantissa >> removable) * 5n ** -exponent;
  return remember(num(`${sign === '-' ? '-' : ''}${coefficient}e${exponent}`), text, rounded);
}

export function parseNumber(name, text) {
  if (nonFinite.test(text)) {
    throw operandTypeError(name, 1, text, 'valid number string');
  }
  const decimalParts = decimal.exec(text);
  if (decimalParts) return decimalValue(name, text, decimalParts.slice(1).map(part => part?.replaceAll('_', '')));
  const hexParts = hex.exec(text);
  if (hexParts) return hexValue(name, text, hexParts.slice(1).map(part => part?.replaceAll('_', '')));
  throw parseFloatError(name, text, 'invalid syntax');
}
