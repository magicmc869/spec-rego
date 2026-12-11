import { decimalOf, num } from '../core/number.js';
import { builtinError, operandError, operandOf, operandTypeError } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { arrayOf, isNumber } from '../core/value.js';
import { civilOf } from './time-rfc3339.js';

const ADD_DATE = 'time.add_date';
const DIFF = 'time.diff';
const MIN_NS = -(1n << 63n);
const MAX_NS = (1n << 63n) - 1n;
const NS_PER_SECOND = 1_000_000_000n;
const SECONDS_PER_DAY = 86_400n;

function fitsInt64(value) {
  return value >= MIN_NS && value <= MAX_NS;
}

function nearestQuotient(numerator, denominator) {
  const quotient = numerator / denominator;
  const twiceRemainder = 2n * (numerator % denominator);
  if (twiceRemainder > denominator || (twiceRemainder === denominator && quotient % 2n === 1n)) {
    return quotient + 1n;
  }
  return quotient;
}

const bitLength = (value) => value.toString(2).length;

function roundSignificand(value, precision) {
  const shift = BigInt(Math.max(0, bitLength(value) - precision));
  return nearestQuotient(value, 1n << shift) << shift;
}

// Go's decimal parser builds its divisor at 128 bits, squaring the factors at 192 bits.
// The intermediate rounding can decide which side of a timestamp midpoint a decimal falls on.
function roundedPowerOfFive(exponent) {
  if (exponent <= 27n) return 5n ** exponent;
  let divisor = 5n ** 27n;
  let factor = 5n;
  for (let power = exponent - 27n; power > 0n; power >>= 1n) {
    if ((power & 1n) === 1n) divisor = roundSignificand(divisor * factor, 128);
    factor = roundSignificand(factor * factor, 192);
  }
  return divisor;
}

function roundedTimestamp(text) {
  const [, whole, fraction = '', power = '0'] = /^-?([0-9]+)(?:\.([0-9]+))?(?:[eE]([+-]?[0-9]+))?$/.exec(text);
  const places = BigInt(fraction.length) - BigInt(power);
  const numerator = BigInt(whole + fraction);
  const denominator = roundedPowerOfFive(places) << places;
  let exponent = bitLength(numerator) - bitLength(denominator);
  const belowPower = exponent < 0
    ? (numerator << BigInt(-exponent)) < denominator
    : numerator < (denominator << BigInt(exponent));
  if (belowPower) exponent -= 1;

  const shift = BigInt(63 - exponent);
  const mantissa = nearestQuotient(numerator << shift, denominator);
  const integer = mantissa >> shift;
  return (integer << shift) === mantissa ? integer : null;
}

function timestampNumber(value) {
  const { sign, digits, exp } = decimalOf(value);
  if (sign === 0) return 0n;
  if (exp < 0n || exp > 19n) return null;
  const zeros = exp - BigInt(digits.length);
  const magnitude = zeros >= 0n ? BigInt(digits) * 10n ** zeros : roundedTimestamp(value.text);
  return magnitude === null ? null : BigInt(sign) * magnitude;
}

function timestamp(name, value) {
  let number = value;
  // OPA reports position 1 for either timestamp and for its array elements.
  if (Array.isArray(value) && value.length > 0) {
    number = operandOf(name, 1, value[0], 'number');
    if (value.length > 1) {
      const zone = operandOf(name, 1, value[1], 'string');
      if (zone.includes('..') || zone.startsWith('/') || zone.startsWith('\\')) {
        throw builtinError(name, 'time: invalid location name');
      }
      if (zone !== '' && zone !== 'UTC') throw builtinError(name, `unknown time zone ${zone}`);
    }
    if (value.length > 2) operandOf(name, 1, value[2], 'string');
  } else if (!isNumber(value)) {
    throw operandTypeError(name, 1, value, 'either number (ns) or [number (ns), string (tz)]');
  }

  const ns = timestampNumber(number);
  if (ns === null || !fitsInt64(ns)) throw builtinError(name, 'timestamp too big');
  return ns;
}

function offset(value, pos) {
  const { text } = operandOf(ADD_DATE, pos, value, 'number');
  // OPA's integer parser counts the decimal point and trailing zeroes in its digit budget.
  const length = text.startsWith('-') ? text.length - 1 : text.length;
  if (length <= 19 && /^-?[0-9]+(?:\.0+)?$/.test(text)) {
    const count = BigInt(text.split('.')[0]);
    if (fitsInt64(count)) return count;
  }
  throw operandError(ADD_DATE, pos, 'must be integer number but got floating-point number');
}

const int64 = (value) => BigInt.asIntN(64, value);
const uint64 = (value) => BigInt.asUintN(64, value);

// Go stores calendar days relative to March 1 of year -292277022400.
// The unsigned arithmetic and signed seconds conversion also define extreme offsets.
function absoluteDay(year, month, day) {
  const janOrFeb = month < 2n;
  const marchMonth = janOrFeb ? month + 10n : month - 2n;
  const marchYear = uint64(year + 292_277_022_400n - BigInt(janOrFeb));
  const centuryDays = uint64(146_097n * (marchYear / 100n)) / 4n;
  const yearDays = 1_461n * (marchYear % 100n) / 4n;
  return centuryDays + yearDays + (153n * marchMonth + 2n) / 5n + day - 1n;
}

const UNIX_EPOCH_DAY = absoluteDay(1970n, 0n, 1n);
const UNIX_TO_INTERNAL = (UNIX_EPOCH_DAY - absoluteDay(1n, 0n, 1n)) * SECONDS_PER_DAY;

function clockSeconds({ hour, minute, second }) {
  return (hour * 60 + minute) * 60 + second;
}

function addDate([value, years, months, days]) {
  const date = civilOf(timestamp(ADD_DATE, value));
  const yearOffset = offset(years, 2);
  const monthOffset = offset(months, 3);
  const dayOffset = offset(days, 4);
  const month = int64(BigInt(date.month - 1) + monthOffset);
  const monthInYear = (month % 12n + 12n) % 12n;
  const year = int64(BigInt(date.year) + yearOffset + (month - monthInYear) / 12n);
  const day = int64(BigInt(date.day) + dayOffset);

  const unixDay = absoluteDay(year, monthInYear, day) - UNIX_EPOCH_DAY;
  const internal = int64(unixDay * SECONDS_PER_DAY + BigInt(clockSeconds(date)) + UNIX_TO_INTERNAL);
  const result = (internal - UNIX_TO_INTERNAL) * NS_PER_SECOND + BigInt(date.nanos);
  if (!fitsInt64(result)) throw builtinError(ADD_DATE, 'time outside of valid range');
  return num(result);
}

function monthLength({ year, month }) {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function diff([first, second]) {
  const a = timestamp(DIFF, first);
  const b = timestamp(DIFF, second);
  const earlier = civilOf(a <= b ? a : b);
  const later = civilOf(a <= b ? b : a);

  // Borrow in civil time, using the length of the earlier timestamp's month.
  const clockDelta = clockSeconds(later) - clockSeconds(earlier);
  const seconds = (clockDelta + 86_400) % 86_400;
  const dayDelta = later.day - earlier.day - Number(clockDelta < 0);
  const days = dayDelta < 0 ? dayDelta + monthLength(earlier) : dayDelta;
  const monthDelta = later.month - earlier.month - Number(dayDelta < 0);
  const months = (monthDelta + 12) % 12;
  const years = later.year - earlier.year - Number(monthDelta < 0);

  return arrayOf([years, months, days, Math.floor(seconds / 3600),
    Math.floor(seconds / 60) % 60, seconds % 60].map(num));
}

defineBuiltin(ADD_DATE, { fn: addDate });
defineBuiltin(DIFF, { fn: diff });
