import { decimalOf, num } from '../core/number.js';
import { builtinError, operandOf, operandTypeError } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { arrayOf, isNumber } from '../core/value.js';
import { civilOf } from './time-rfc3339.js';

const MIN_NS = -(1n << 63n);
const MAX_NS = (1n << 63n) - 1n;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function checkZone(name, zone) {
  if (zone === '' || zone === 'UTC') return;
  if (zone.includes('..') || zone.startsWith('/') || zone.startsWith('\\')) {
    throw builtinError(name, 'time: invalid location name');
  }
  throw builtinError(name, `unknown time zone ${zone}`);
}

function timestampOperand(name, arg) {
  if (isNumber(arg)) return arg;
  if (!Array.isArray(arg) || arg.length === 0) {
    throw operandTypeError(name, 1, arg, 'either number (ns) or [number (ns), string (tz)]');
  }

  const timestamp = operandOf(name, 1, arg[0], 'number');
  if (arg.length >= 2) checkZone(name, operandOf(name, 1, arg[1], 'string'));
  // OPA's shared time operand checks an optional layout even for these builtins.
  if (arg.length >= 3) operandOf(name, 1, arg[2], 'string');
  return timestamp;
}

function integerMagnitude(digits, places) {
  if (places >= digits.length) return BigInt(digits.padEnd(places, '0'));
  const scale = 10n ** BigInt(digits.length - places);
  const magnitude = BigInt(digits);
  const fraction = magnitude % scale;
  const roundUp = fraction * 2n > scale;
  const nearest = magnitude / scale + BigInt(roundUp);
  if (nearest === 0n) return null;

  // OPA rounds these decimals to a 64-bit significand. The integer is
  // representable, and ties at half its spacing round to it. Immediately
  // below a power of two the spacing is half as large.
  const belowPowerOfTwo = roundUp && (nearest & (nearest - 1n)) === 0n;
  const shift = 65 - nearest.toString(2).length + Number(belowPowerOfTwo);
  const distance = roundUp ? scale - fraction : fraction;
  return (distance << BigInt(shift)) <= scale ? nearest : null;
}

function timestampNanoseconds(name, arg) {
  const { sign, digits, exp } = decimalOf(timestampOperand(name, arg));
  if (sign === 0) return 0n;
  if (exp < 0n || exp > 19n) throw builtinError(name, 'timestamp too big');
  const magnitude = integerMagnitude(digits, Number(exp));
  if (magnitude === null) throw builtinError(name, 'timestamp too big');
  const ns = BigInt(sign) * magnitude;
  if (ns < MIN_NS || ns > MAX_NS) throw builtinError(name, 'timestamp too big');
  return ns;
}

function definePart(part, select) {
  const name = `time.${part}`;
  defineBuiltin(name, { fn: ([arg]) => select(civilOf(timestampNanoseconds(name, arg))) });
}

definePart('date', ({ year, month, day }) => arrayOf([num(year), num(month), num(day)]));
definePart('clock', ({ hour, minute, second }) => arrayOf([num(hour), num(minute), num(second)]));
definePart('weekday', ({ weekday }) => WEEKDAYS[weekday]);
