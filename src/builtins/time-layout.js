import { decimalOf, num, RegoNumber, toBigInt } from '../core/number.js';
import { builtinError, operandOf, operandTypeError } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { formatLayout } from './time-layout/format.js';
import { DEFAULT_LAYOUT, resolveLayout } from './time-layout/layout.js';
import { parseLayout } from './time-layout/parse.js';

const PARSE = 'time.parse_ns';
const FORMAT = 'time.format';
const MIN_NS = -(1n << 63n);
const MAX_NS = (1n << 63n) - 1n;

function outsideInt64(ns) {
  return ns === null || ns < MIN_NS || ns > MAX_NS;
}

function parseTime([format, input]) {
  const layout = resolveLayout(operandOf(PARSE, 1, format, 'string'));
  const value = operandOf(PARSE, 2, input, 'string');
  const ns = parseLayout(layout, value);
  if (outsideInt64(ns)) throw builtinError(PARSE, 'time outside of valid range');
  return num(ns);
}

// OPA parses timestamps as a 64-bit binary significand before checking Int64
// exactness. A decimal fraction close enough to an integer can round to it.
function roundedTimestamp(value) {
  const { sign, digits, exp } = decimalOf(value);
  if (exp < 0n || exp > 19n) return null;
  if (BigInt(digits.length) <= exp) return toBigInt(value);
  const numerator = BigInt(digits);
  const denominator = 10n ** (BigInt(digits.length) - exp);
  const power = numerator.toString(2).length - denominator.toString(2).length;
  const belowPower = power < 0 ? numerator << BigInt(-power) < denominator :
    numerator < denominator << BigInt(power);
  const scale = 63 - power + Number(belowPower);
  const scaled = numerator << BigInt(scale);
  let significand = scaled / denominator;
  const remainder = scaled % denominator;
  if (remainder * 2n > denominator || (remainder * 2n === denominator && significand % 2n === 1n)) {
    significand += 1n;
  }
  const integer = significand >> BigInt(scale);
  return (integer << BigInt(scale)) === significand ? BigInt(sign) * integer : null;
}

function formatTime([arg]) {
  let timestamp = arg;
  let layout = '';
  if (Array.isArray(arg) && arg.length > 0) {
    timestamp = operandOf(FORMAT, 1, arg[0], 'number');
    if (arg.length > 1) {
      const zone = operandOf(FORMAT, 1, arg[1], 'string');
      if (zone !== '' && zone !== 'UTC') throw builtinError(FORMAT, `unknown time zone ${zone}`);
    }
    if (arg.length > 2) layout = operandOf(FORMAT, 1, arg[2], 'string');
  } else if (!(arg instanceof RegoNumber)) {
    throw operandTypeError(FORMAT, 1, arg, 'either number (ns) or [number (ns), string (tz)]');
  }

  const ns = roundedTimestamp(timestamp);
  if (outsideInt64(ns)) throw builtinError(FORMAT, 'timestamp too big');
  return formatLayout(layout === '' ? DEFAULT_LAYOUT : resolveLayout(layout), ns);
}

defineBuiltin(PARSE, { fn: parseTime });
defineBuiltin(FORMAT, { fn: formatTime });
