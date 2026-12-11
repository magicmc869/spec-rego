// OPA checks exponent-form numbers after decoding, once duplicate keys are resolved.
import { decimalOf } from '../../core/number.js';
import { isNumber, isObject } from '../../core/value.js';
import { JSONScanError } from './scan.js';

const MAX_EXP = 100000;
const MAX_INT64 = (1n << 63n) - 1n;
const MIN_INT64 = -(1n << 63n);
const MIN_FLOAT_EXP = -(1n << 31n);
const MAX_FLOAT_EXP = -MIN_FLOAT_EXP - 1n;
const LOG2_10 = Math.log2(10);

function mantissaParts(text, marker) {
  const mantissa = text.slice(0, marker);
  const dot = mantissa.indexOf('.');
  return {
    significand: BigInt(mantissa.replace('.', '').replace(/^-/, '')),
    fraction: dot < 0 ? 0n : BigInt(mantissa.length - dot - 1),
  };
}

function roundedProduct(a, b, precision) {
  const product = a.significand * b.significand;
  const drop = BigInt(product.toString(2).length - precision);
  const shift = a.shift + b.shift;
  if (drop <= 0n) return { significand: product, shift };
  let significand = product >> drop;
  const rest = product - (significand << drop);
  const half = 1n << (drop - 1n);
  if (rest > half || (rest === half && (significand & 1n))) significand++;
  return { significand, shift: shift + drop };
}

function powerOfFive(exponent) {
  // big.Float seeds with exact powers through 5^27 and rounds each step of
  // exponentiation by squaring. The squaring uses 64 extra bits.
  if (exponent <= 27n) return { significand: 5n ** exponent, shift: 0n };
  let factor = { significand: 5n, shift: 0n };
  let product = { significand: 5n ** 27n, shift: 0n };
  for (let remaining = exponent - 27n; remaining > 0n; remaining >>= 1n) {
    if (remaining & 1n) product = roundedProduct(product, factor, 128);
    factor = roundedProduct(factor, factor, 192);
  }
  return product;
}

function compareRoundedBoundary(text, marker, exponent, boundary) {
  const { significand, fraction } = mantissaParts(text, marker);
  const scale = exponent - fraction;
  const power = powerOfFive(scale < 0n ? -scale : scale);
  const midpoint = (1n << 65n) - 1n;
  const left = scale < 0n ? significand : significand * power.significand;
  const right = scale < 0n ? midpoint * power.significand : midpoint;
  const shift = scale + (scale < 0n ? -power.shift : power.shift) - BigInt(boundary - 65);
  // A tie rounds up to the even mantissa at the power of two.
  return shift >= 0n ? (left << shift) >= right : left >= (right << -shift);
}

function outsideRange(text, marker, exponent, binaryLog) {
  const margin = 1e-9;
  if (binaryLog > MAX_EXP + margin || binaryLog < -MAX_EXP - 1 - margin) return true;
  if (binaryLog < MAX_EXP - margin && binaryLog > -MAX_EXP - 1 + margin) return false;
  const upper = binaryLog > 0;
  const atOrAbove = compareRoundedBoundary(text, marker, exponent, upper ? MAX_EXP : -MAX_EXP - 1);
  return upper === atOrAbove;
}

function checkExponent(number, marker) {
  const text = number.text;
  const expText = text.slice(marker + 1);
  const expDigits = expText.replace(/^[+-]?0*/, '');
  if (expDigits.length > 19) throw new JSONScanError('invalid number: invalid float');
  const exponent = BigInt(expDigits) * (expText.startsWith('-') ? -1n : 1n);
  if (exponent < MIN_INT64 || exponent > MAX_INT64) throw new JSONScanError('invalid number: invalid float');
  // OPA's fast check adds the mantissa width in a signed machine integer.
  const abs = exponent < 0n ? BigInt.asIntN(64, -exponent) : exponent;
  if (BigInt.asIntN(64, BigInt(marker) + abs) <= BigInt(MAX_EXP / 4)) return;

  const decimal = decimalOf(number);
  if (decimal.sign === 0) return;

  // big.Float applies the binary contribution before multiplying by the power of five.
  if (abs + 4n * BigInt(marker) >= MAX_FLOAT_EXP) {
    const { significand, fraction } = mantissaParts(text, marker);
    const bits = BigInt(significand.toString(2).length);
    const binaryShift = BigInt.asIntN(64, exponent + bits - fraction);
    if (binaryShift < MIN_FLOAT_EXP || binaryShift > MAX_FLOAT_EXP) {
      throw new JSONScanError('invalid number: invalid float');
    }
  }

  const leading = Number(`0.${decimal.digits.slice(0, 17)}`);
  const binaryLog = Number(decimal.exp) * LOG2_10 + Math.log2(leading);
  // big.Float underflows to zero at this point. OPA still keeps the original number text.
  if (binaryLog < Number(MIN_FLOAT_EXP) - 1) return;
  if (outsideRange(text, marker, exponent, binaryLog)) throw new JSONScanError('invalid number: number too big');
}

export function checkNumbers(root) {
  const pending = [root];
  while (pending.length > 0) {
    const value = pending.pop();
    if (isNumber(value)) {
      const marker = value.text.search(/[eE]/);
      if (marker >= 0) checkExponent(value, marker);
    } else if (Array.isArray(value)) {
      for (const item of value) pending.push(item);
    } else if (isObject(value)) {
      for (const [, item] of value) pending.push(item);
    }
  }
}
