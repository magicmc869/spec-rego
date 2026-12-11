/*
 * Decimal scaling follows Go math/big/floatconv.go.
 *
 * Copyright 2009 The Go Authors.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are
 * met:
 *
 *    * Redistributions of source code must retain the above copyright
 * notice, this list of conditions and the following disclaimer.
 *    * Redistributions in binary form must reproduce the above
 * copyright notice, this list of conditions and the following disclaimer
 * in the documentation and/or other materials provided with the
 * distribution.
 *    * Neither the name of Google LLC nor the names of its
 * contributors may be used to endorse or promote products derived from
 * this software without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
 * "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
 * LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
 * A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
 * OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
 * SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
 * LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
 * DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
 * THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

import { InternalError } from '../../core/errors.js';

// A magnitude is mantissa × 2^exponent. Nonzero mantissas have 64 bits,
// and zero retains its own sign for multiplication and division.
const PRECISION = 64;

function bitLength(integer) {
  return integer.toString(2).length;
}

export function roundEven(quotient, remainder, divisor) {
  const doubled = remainder * 2n;
  if (doubled > divisor || (doubled === divisor && (quotient & 1n) !== 0n)) return quotient + 1n;
  return quotient;
}

function rounded(numerator, denominator, exponent, negative, precision = PRECISION) {
  if (numerator === 0n) return { negative, mantissa: 0n, exponent: 0 };
  const difference = bitLength(numerator) - bitLength(denominator);
  const below = difference >= 0
    ? numerator < (denominator << BigInt(difference))
    : (numerator << BigInt(-difference)) < denominator;
  const shift = difference - Number(below) - (precision - 1);
  const dividend = numerator << BigInt(Math.max(0, -shift));
  const divisor = denominator << BigInt(Math.max(0, shift));
  const mantissa = roundEven(dividend / divisor, dividend % divisor, divisor);
  const power = exponent + shift;
  if (mantissa === 1n << BigInt(precision)) return { negative, mantissa: mantissa >> 1n, exponent: power + 1 };
  return { negative, mantissa, exponent: power };
}

// math/big first scales the decimal coefficient by a power of five
// computed at 128 bits, then rounds the operand to 64 bits.
function powerOfFive(power) {
  const initial = Math.min(27, power);
  let result = { mantissa: 5n ** BigInt(initial), exponent: 0 };
  let factor = { mantissa: 5n, exponent: 0 };
  for (let remaining = power - initial; remaining > 0; remaining = Math.floor(remaining / 2)) {
    if (remaining % 2 === 1) {
      result = rounded(result.mantissa * factor.mantissa, 1n, result.exponent + factor.exponent, false, 128);
    }
    if (remaining > 1) factor = rounded(factor.mantissa ** 2n, 1n, factor.exponent * 2, false, 192);
  }
  return result;
}

export function binaryOf(number) {
  const negative = number.text.startsWith('-');
  const [, whole, fraction = '', exp = '0'] = /^-?(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(number.text);
  const coefficient = BigInt(whole + fraction);
  if (coefficient === 0n) return { negative, mantissa: 0n, exponent: 0 };
  const power = Number(BigInt(exp) - BigInt(fraction.length));
  if (!Number.isSafeInteger(power)) throw new InternalError('arithmetic exponent out of range');
  const { mantissa, exponent } = powerOfFive(Math.abs(power));
  if (power < 0) return rounded(coefficient, mantissa, power - exponent, negative);
  return rounded(coefficient * mantissa, 1n, power + exponent, negative);
}

function signedMantissa(value, exponent) {
  const magnitude = value.mantissa << BigInt(value.exponent - exponent);
  return value.negative ? -magnitude : magnitude;
}

export function addFloat(a, b) {
  if (a.mantissa === 0n && b.mantissa === 0n) return { ...a, negative: a.negative && b.negative };
  if (a.mantissa === 0n) return b;
  if (b.mantissa === 0n) return a;
  // Beyond this gap, even a subtraction at a power of two rounds back
  // to the operand with the larger magnitude.
  if (a.exponent - b.exponent > PRECISION + 1) return a;
  if (b.exponent - a.exponent > PRECISION + 1) return b;
  const exponent = Math.min(a.exponent, b.exponent);
  const sum = signedMantissa(a, exponent) + signedMantissa(b, exponent);
  return rounded(sum < 0n ? -sum : sum, 1n, exponent, sum < 0n);
}

export function multiplyFloat(a, b) {
  return rounded(a.mantissa * b.mantissa, 1n, a.exponent + b.exponent, a.negative !== b.negative);
}

export function divideFloat(a, b) {
  return rounded(a.mantissa, b.mantissa, a.exponent - b.exponent, a.negative !== b.negative);
}

export function floatIsInteger({ mantissa, exponent }) {
  if (exponent >= 0) return true;
  if (exponent <= -PRECISION) return false;
  const shift = BigInt(-exponent);
  return ((mantissa >> shift) << shift) === mantissa;
}
