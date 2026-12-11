import { numberSign, padSigned } from './text.js';

// A finite double is exactly mantissa * 2^power, also for subnormal values.
function binaryParts(value) {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  const bits = view.getBigUint64(0);
  const field = Number((bits >> 52n) & 0x7ffn);
  const fraction = bits & ((1n << 52n) - 1n);
  return {
    mantissa: field === 0 ? fraction : fraction | (1n << 52n),
    power: Math.max(field, 1) - 1075,
    negative: (bits >> 63n) !== 0n,
  };
}

const ZERO = { digits: '', point: 0 };
const trimZeros = (digits) => digits.replace(/0+$/, '');

function exactDecimal({ mantissa, power }) {
  if (mantissa === 0n) return ZERO;
  const digits = power >= 0 ? (mantissa << BigInt(power)).toString()
    : (mantissa * 5n ** BigInt(-power)).toString();
  return { digits: trimZeros(digits), point: digits.length + Math.min(0, power) };
}

function shortestDecimal(value) {
  if (value === 0) return ZERO;
  const [digits, exponent] = Math.abs(value).toExponential().split('e');
  return { digits: digits.replace('.', ''), point: Number(exponent) + 1 };
}

function roundDecimal({ digits, point }, count) {
  if (count < 0) return ZERO;
  if (digits.length <= count) return { digits, point };

  const kept = digits.slice(0, count);
  const next = digits[count];
  // Exact digits omit trailing zeros, so a final 5 is the only halfway case.
  const halfway = next === '5' && count === digits.length - 1;
  const carry = next > '5' || next === '5' && (!halfway || Number(kept.at(-1) ?? '0') % 2 === 1);
  if (!carry) return kept ? { digits: trimZeros(kept), point } : ZERO;
  const incremented = (BigInt(kept || '0') + 1n).toString();
  return { digits: trimZeros(incremented), point: point + Number(incremented.length > count) };
}

function fixed({ digits, point }, precision) {
  const whole = point <= 0 ? '0' : digits.slice(0, point).padEnd(point, '0');
  if (precision === 0) return whole;
  const fraction = point < 0 ? '0'.repeat(-point) + digits : digits.slice(point);
  return `${whole}.${fraction.padEnd(precision, '0')}`;
}

function exponentText(exponent, minDigits) {
  const sign = exponent < 0 ? '-' : '+';
  return sign + String(Math.abs(exponent)).padStart(minDigits, '0');
}

function scientific({ digits, point }, precision, marker) {
  const first = digits[0] ?? '0';
  const fraction = precision ? '.' + digits.slice(1).padEnd(precision, '0') : '';
  return first + fraction + marker + exponentText(digits ? point - 1 : 0, 2);
}

function general(parts, precision, marker) {
  const exponent = parts.point - 1;
  if (exponent < -4 || exponent >= (precision ?? 6)) {
    return scientific(parts, Math.max(0, parts.digits.length - 1), marker);
  }
  return fixed(parts, Math.max(0, parts.digits.length - parts.point));
}

function decimalText(value, binary, verb, precision) {
  if (verb === 'g' || verb === 'G' || verb === 'v') {
    const count = precision === undefined ? undefined : Math.max(1, precision);
    const parts = count === undefined ? shortestDecimal(value) : roundDecimal(exactDecimal(binary), count);
    return general(parts, count, verb === 'G' ? 'E' : 'e');
  }
  const count = precision ?? 6;
  const parts = exactDecimal(binary);
  if (verb === 'f' || verb === 'F') return fixed(roundDecimal(parts, parts.point + count), count);
  return scientific(roundDecimal(parts, count + 1), count, verb);
}

function roundBinary(value, shift) {
  const high = value >> shift;
  const half = 1n << (shift - 1n);
  const low = value - (high << shift);
  return low > half || low === half && (high & 1n) !== 0n ? high + 1n : high;
}

function hexMantissa({ mantissa, power }, precision) {
  if (mantissa === 0n) return ['0', 0];
  const size = mantissa.toString(2).length;
  let exponent = power + size - 1;
  // Normalize subnormals before rounding to a whole number of hex digits.
  let normalized = mantissa << BigInt(53 - size);
  if (precision !== undefined && precision < 13) {
    const shift = BigInt(52 - 4 * precision);
    normalized = roundBinary(normalized, shift) << shift;
    if (normalized >= (1n << 53n)) {
      normalized >>= 1n;
      exponent += 1;
    }
  }
  return [trimZeros(normalized.toString(16)), exponent];
}

function hexText(binary, verb, precision) {
  const [digits, exponent] = hexMantissa(binary, precision);
  const fraction = digits.slice(1).padEnd(precision ?? 0, '0');
  const point = fraction ? '.' + fraction : '';
  const text = `0x${digits[0]}${point}p${exponentText(exponent, 2)}`;
  return verb === 'X' ? text.toUpperCase() : text;
}

function alternate(text, verb, precision) {
  const hex = verb === 'x' || verb === 'X';
  const cut = text.search(hex ? /[pP]/ : /[eE]/);
  const head = cut < 0 ? text : text.slice(0, cut);
  const tail = cut < 0 ? '' : text.slice(cut);
  const target = /^[gGvx]$/.test(verb) ? (precision ?? 6) : 0;
  const count = head.replace('.', '').replace(/^0+/, '').length || 1;
  return head + (head.includes('.') ? '' : '.') + '0'.repeat(Math.max(0, target - count)) + tail;
}

export function formatFloat(value, verb, spec) {
  const binary = binaryParts(value);
  let text;
  if (verb === 'b') text = `${binary.mantissa}p${exponentText(binary.power, 1)}`;
  else if (verb === 'x' || verb === 'X') text = hexText(binary, verb, spec.precision);
  else text = decimalText(value, binary, verb, spec.precision);
  if (spec.sharp && verb !== 'b') text = alternate(text, verb, spec.precision);
  return padSigned(numberSign(binary.negative, spec), text, spec);
}
