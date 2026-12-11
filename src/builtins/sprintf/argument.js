import { toFloat } from '../../core/number.js';
import { textOf } from '../../core/text.js';
import { isNumber } from '../../core/value.js';
import { formatFloat } from './float.js';
import { formatInteger, formatRune } from './integer.js';
import { formatString, pad } from './text.js';

const MIN_INT64 = -(1n << 63n);
const MAX_INT64 = (1n << 63n) - 1n;

export function goArgument(value) {
  if (typeof value === 'string') return value;
  if (!isNumber(value)) return textOf(value);
  // OPA chooses the Go number type from the spelling, so 1 and 1.0 format differently.
  if (/^-?[0-9]+$/.test(value.text)) return BigInt(value.text);
  const number = toFloat(value);
  return Number.isFinite(number) ? number : value.text;
}

export function formatType(arg) {
  if (typeof arg === 'string') return 'string';
  if (typeof arg === 'number') return 'float64';
  return arg >= MIN_INT64 && arg <= MAX_INT64 ? 'int64' : '*big.Int';
}

function defaultSpec(spec) {
  return { ...spec, sharpV: spec.sharp, plusV: spec.plus, sharp: false, plus: false };
}

function bigFields(value, spec) {
  // Go's bad-verb formatter reflects the sign and little-endian words of a big.Int.
  const negative = value < 0n;
  let magnitude = negative ? -value : value;
  const words = [];
  const wordSpec = { ...spec, sharp: spec.sharpV };
  const verb = spec.sharpV ? 'x' : 'd';
  while (magnitude > 0n) {
    const word = BigInt.asUintN(64, magnitude);
    words.push(formatInteger(word, verb, wordSpec, false));
    magnitude >>= 64n;
  }
  const sign = pad(String(negative), spec);
  if (spec.sharpV) return `&big.Int{neg:${sign}, abs:big.nat{${words.join(', ')}}}`;
  return `&{${spec.plusV ? 'neg:' : ''}${sign} ${spec.plusV ? 'abs:' : ''}[${words.join(' ')}]}`;
}

function formatBig(value, verb, spec) {
  if (/^[bdoxXvOs]$/.test(verb)) {
    return formatInteger(value, verb, { ...spec, plus: spec.plus || spec.plusV }, true);
  }
  // OPA's %p exposes a Go heap address. Use a stable diagnostic for that case.
  if (verb === 'w' || verb === 'p') return `%!${verb}(*big.Int=${bigFields(value, spec)})`;
  return `%!${verb}(big.Int=${value})`;
}

function formatScalar(value, verb, spec, type) {
  if (type === 'int64') {
    if (/^[cqU]$/.test(verb)) return formatRune(value, verb, spec);
    if (/^[bdoxXvO]$/.test(verb)) return formatInteger(value, verb, spec, false);
  } else if (type === 'float64') {
    if (/^[beEfFgGvxX]$/.test(verb)) return formatFloat(value, verb, spec);
  } else if (/^[svqxX]$/.test(verb)) return formatString(value, verb, spec);
  return `%!${verb}(${type}=${formatScalar(value, 'v', spec, type)})`;
}

export function formatArgument(arg, verb, spec) {
  const type = formatType(arg);
  if (verb === 'T') return formatString(type, 's', spec);
  const flags = verb === 'v' || verb === 'w' ? defaultSpec(spec) : spec;
  return type === '*big.Int' ? formatBig(arg, verb, flags) : formatScalar(arg, verb, flags, type);
}
