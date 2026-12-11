import { builtinError } from '../../core/operands.js';
import { chunks, fractionWidth, MONTHS, WEEKDAYS } from './layout.js';

const NAME = 'time.parse_ns';
const SECOND = 1_000_000_000n;
const DAY_SECONDS = 86_400n;
const MONTH_LENGTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

// Keep each UTF-8 byte in one string position. Go reports mismatches at byte
// boundaries, even when the layouts share only part of a UTF-8 character.
function byteString(text) {
  return encodeURIComponent(text.toWellFormed()).replace(/%([0-9A-F]{2})/g,
    (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function quoteBytes(text) {
  return '"' + text.replace(/[\x00-\x1f\x80-\xff"\\]/g, (ch) => {
    if (ch === '"' || ch === '\\') return '\\' + ch;
    return '\\x' + ch.charCodeAt(0).toString(16).padStart(2, '0');
  }) + '"';
}

function skipLiteral(value, literal) {
  let pos = 0;
  for (let i = 0; i < literal.length; i += 1) {
    if (literal[i] === ' ') {
      if (pos < value.length && value[pos] !== ' ') return { rest: value.slice(pos), ok: false };
      while (literal[i + 1] === ' ') i += 1;
      while (value[pos] === ' ') pos += 1;
    } else {
      if (value[pos] !== literal[i]) return { rest: value.slice(pos), ok: false };
      pos += 1;
    }
  }
  return { rest: value.slice(pos), ok: true };
}

// Field, digit pattern, and optional inclusive bounds.
const NUMERIC = new Map([
  ['2006', ['year', /^[0-9]{4}/]],
  ['06', ['year', /^(?:[0-9]{2}|[+-][0-9])/]],
  ['1', ['month', /^[0-9]{1,2}/, 1, 12]],
  ['01', ['month', /^[0-9]{2}/, 1, 12]],
  ['2', ['day', /^[0-9]{1,2}/]],
  ['_2', ['day', /^ ?[0-9]{1,2}/]],
  ['02', ['day', /^[0-9]{2}/]],
  ['__2', ['yday', /^ {0,2}[0-9]{1,3}/]],
  ['002', ['yday', /^[0-9]{3}/]],
  ['15', ['hour', /^[0-9]{1,2}/, 0, 23]],
  ['3', ['hour', /^[0-9]{1,2}/, 0, 12]],
  ['03', ['hour', /^[0-9]{2}/, 0, 12]],
  ['4', ['minute', /^[0-9]{1,2}/, 0, 59]],
  ['04', ['minute', /^[0-9]{2}/, 0, 59]],
  ['5', ['second', /^[0-9]{1,2}/, 0, 59]],
  ['05', ['second', /^[0-9]{2}/, 0, 59]],
]);

function readNumber(value, token, fields, fail, range) {
  const [name, pattern, min, max] = NUMERIC.get(token);
  const match = pattern.exec(value);
  if (!match) fail(value, token);
  const digits = match[0];
  let number = Number(digits);
  if (token === '06') number += number >= 69 ? 1900 : 2000;
  if (number < min || number > max) range(name);
  fields[name] = number;
  return value.slice(digits.length);
}

const NAMES = new Map([
  ['January', MONTHS], ['Jan', MONTHS.map((name) => name.slice(0, 3))],
  ['Monday', WEEKDAYS], ['Mon', WEEKDAYS.map((name) => name.slice(0, 3))],
]);

function readName(value, token, fields, fail) {
  const names = NAMES.get(token);
  const index = names.findIndex((name) => value.slice(0, name.length).toLowerCase() === name.toLowerCase());
  if (index < 0) fail(value, token);
  if (token === 'January' || token === 'Jan') fields.month = index + 1;
  return value.slice(names[index].length);
}

const OPTIONAL_FRACTION = /^[.,][0-9]+/;
const IS_FRACTION = /^[.,]/;

function readFraction(value, token, fields, fail, range) {
  if (token[1] === '0') {
    const width = fractionWidth(token);
    const digits = value.slice(1, 1 + Math.min(width, 9));
    if (!IS_FRACTION.test(value) || value.length <= width || !/^[+-]?[0-9]*$/.test(digits)) {
      fail(value, token);
    }
    const number = Number(digits === '+' || digits === '-' ? 0 : digits);
    if (number < 0) range('fractional second');
    fields.nanos = number * 10 ** (9 - digits.length);
    return value.slice(1 + width);
  }
  const match = OPTIONAL_FRACTION.exec(value);
  if (!match) return value;
  fields.nanos = Number(match[0].slice(1, 10).padEnd(9, '0'));
  return value.slice(match[0].length);
}

function signedZone(value) {
  const match = /^[+-][0-9]+/.exec(value);
  return match && Math.abs(Number(match[0])) <= 23 ? match[0] : '';
}

function readZoneName(value, fields, fail) {
  if (value.startsWith('UTC')) {
    fields.utc = true;
    return value.slice(3);
  }
  if (value.startsWith('GMT')) {
    return value.slice(3 + signedZone(value.slice(3)).length);
  }
  const name = /^(?:ChST|MeST|(?:[A-Z]{4}T|[A-Z]{3}T|WITA|[A-Z]{3})(?![A-Z]))/.exec(value)?.[0] ??
    (value.length >= 3 ? signedZone(value) : '');
  if (!name) fail(value, 'MST');
  return value.slice(name.length);
}

function readZoneOffset(value, token, fields, fail, range) {
  if (token[0] === 'Z' && value[0] === 'Z') {
    fields.utc = true;
    return value.slice(1);
  }
  const raw = value.slice(0, token.length);
  const colon = token.includes(':');
  if (raw.length !== token.length || (colon && raw[3] !== ':') || (token.length === 9 && raw[6] !== ':')) {
    fail(value, token);
  }
  const digits = colon ? [raw.slice(1, 3), raw.slice(4, 6), raw.slice(7, 9)] :
    [raw.slice(1, 3), raw.slice(3, 5), raw.slice(5, 7)];
  const parts = digits.map((part) => {
    if (part === '') return 0;
    return /^[0-9]{2}$/.test(part) ? Number(part) : NaN;
  });
  const [hour, minute, second] = parts;
  // Go stops reading the component values at the first malformed number.
  if (!Number.isNaN(hour)) {
    if (!Number.isNaN(minute)) {
      if (second > 60) range('time zone offset second');
      if (minute > 60) range('time zone offset minute');
    }
    if (hour > 24) range('time zone offset hour');
  }
  if (parts.some(Number.isNaN) || (raw[0] !== '+' && raw[0] !== '-')) fail(value, token);
  fields.offset = (raw[0] === '-' ? -1 : 1) * (hour * 3600 + minute * 60 + second);
  return value.slice(raw.length);
}

function readToken(value, token, next, fields, fail, range) {
  if (NUMERIC.has(token)) {
    const rest = readNumber(value, token, fields, fail, range);
    if ((token === '5' || token === '05') && !IS_FRACTION.test(next)) {
      return readFraction(rest, '.9', fields, fail, range);
    }
    return rest;
  }
  if (NAMES.has(token)) return readName(value, token, fields, fail);
  if (IS_FRACTION.test(token)) return readFraction(value, token, fields, fail, range);
  if (token === 'MST') return readZoneName(value, fields, fail);
  if (token[0] === 'Z' || token[0] === '-') return readZoneOffset(value, token, fields, fail, range);

  const meridiem = value.slice(0, 2);
  if (meridiem === token) fields.pm = true;
  else if (meridiem === (token === 'PM' ? 'AM' : 'am')) fields.am = true;
  else fail(value, token);
  return value.slice(2);
}

function monthLengths(year) {
  const lengths = MONTH_LENGTHS.slice();
  if (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)) lengths[1] = 29;
  return lengths;
}

// Count March-based years so each leap day ends its year. The Unix epoch is
// day 719469 on this calendar.
function unixDay(year, month, day) {
  const marchYear = year - Number(month <= 2);
  const marchMonth = (month + 9) % 12;
  return 365 * marchYear + Math.floor(marchYear / 4) - Math.floor(marchYear / 100) +
    Math.floor(marchYear / 400) + Math.floor((153 * marchMonth + 2) / 5) + day - 719469;
}

function calendarDay({ year, yday, month, day }, range, error) {
  const lengths = monthLengths(year);
  if (yday !== undefined) {
    let ordinal = yday;
    let i = 0;
    while (i < lengths.length && ordinal > lengths[i]) {
      ordinal -= lengths[i];
      i += 1;
    }
    if (i === lengths.length || ordinal === 0) range('day-of-year');
    if (month !== undefined && month !== i + 1) error('day-of-year does not match month');
    if (day !== undefined && day !== ordinal) error('day-of-year does not match day');
    month = i + 1;
    day = ordinal;
  }
  month ??= 1;
  day ??= 1;
  if (day === 0 || day > lengths[month - 1]) range('day');
  return unixDay(year, month, day);
}

export function parseLayout(layout, input) {
  const original = byteString(input);
  const template = byteString(layout);
  const error = (message) => { throw builtinError(NAME, `parsing time ${quoteBytes(original)}: ${message}`); };
  const fail = (rest, token) => {
    throw builtinError(NAME, `parsing time ${quoteBytes(original)} as ${quoteBytes(template)}: cannot parse ${quoteBytes(rest)} as ${quoteBytes(token)}`);
  };
  const range = (field) => error(`${field} out of range`);
  const fields = { year: 0, hour: 0, minute: 0, second: 0, nanos: 0 };
  const parts = chunks(template);
  let value = original;
  for (let part = parts.next(); !part.done;) {
    const { literal, token } = part.value;
    const { rest, ok } = skipLiteral(value, literal);
    if (!ok) fail(rest, literal);
    part = parts.next();
    value = token ? readToken(rest, token, part.value.token, fields, fail, range) : rest;
  }
  if (value !== '') error(`extra text: ${quoteBytes(value)}`);
  const days = calendarDay(fields, range, error);
  let { hour } = fields;
  if (fields.pm && hour < 12) hour += 12;
  else if (fields.am && hour === 12) hour = 0;
  // Named zones unknown to UTC leave the instant unchanged. Go also uses -1
  // as the sentinel for a missing numeric offset.
  const offset = fields.utc || fields.offset === -1 ? 0 : fields.offset ?? 0;
  const seconds = hour * 3600 + fields.minute * 60 + fields.second - offset;
  return (BigInt(days) * DAY_SECONDS + BigInt(seconds)) * SECOND + BigInt(fields.nanos);
}
