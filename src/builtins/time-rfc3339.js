import { num } from '../core/number.js';
import { builtinError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';

const NAME = 'time.parse_rfc3339_ns';
const LAYOUT = '2006-01-02T15:04:05Z07:00';
const NS_PER_SECOND = 1_000_000_000n;
const NS_PER_DAY = 86_400n * NS_PER_SECOND;
const MIN_NS = -(1n << 63n);
const MAX_NS = (1n << 63n) - 1n;
const DAYS_PER_ERA = 146_097n;
const MONTH_STARTS = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334, 365];

function isLeap(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

// Count from January 1 of year zero, which is a leap year.
function daysBeforeYear(year) {
  return 365 * year + Math.floor((year + 3) / 4) - Math.floor((year + 99) / 100) +
    Math.floor((year + 399) / 400);
}

const EPOCH_DAY = BigInt(daysBeforeYear(1970));

function daysBeforeMonth(year, month) {
  return MONTH_STARTS[month - 1] + Number(month > 2 && isLeap(year));
}

function mod(value, divisor) {
  return (value % divisor + divisor) % divisor;
}

/** UTC civil fields of integer nanoseconds. Weekdays start at Sunday (0), and yday starts at 1. */
export function civilOf(ns) {
  const withinDay = mod(ns, NS_PER_DAY);
  const unixDay = (ns - withinDay) / NS_PER_DAY;
  const dayFromYearZero = unixDay + EPOCH_DAY;
  const withinEra = mod(dayFromYearZero, DAYS_PER_ERA);
  const era = (dayFromYearZero - withinEra) / DAYS_PER_ERA;
  const eraDay = Number(withinEra);

  // Ignoring leap days can overestimate the year within an era by at most one.
  let eraYear = Math.min(Math.floor(eraDay / 365), 399);
  if (daysBeforeYear(eraYear) > eraDay) eraYear -= 1;
  const yearDay = eraDay - daysBeforeYear(eraYear);
  let month = 1;
  while (yearDay >= daysBeforeMonth(eraYear, month + 1)) month += 1;

  const seconds = Number(withinDay / NS_PER_SECOND);
  return {
    year: Number(era * 400n + BigInt(eraYear)),
    month,
    day: yearDay - daysBeforeMonth(eraYear, month) + 1,
    hour: Math.floor(seconds / 3600),
    minute: Math.floor(seconds / 60) % 60,
    second: seconds % 60,
    nanos: Number(withinDay % NS_PER_SECOND),
    weekday: Number(mod(unixDay + 4n, 7n)),
    yday: yearDay + 1,
  };
}

// Go's time parser quotes control characters and non-ASCII text by UTF-8 byte.
function quote(text) {
  const parts = ['"'];
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (code < 32) parts.push(`\\x${code.toString(16).padStart(2, '0')}`);
    else if (code >= 128) parts.push(encodeURIComponent(ch).toLowerCase().replaceAll('%', '\\x'));
    else if (ch === '"' || ch === '\\') parts.push(`\\${ch}`);
    else parts.push(ch);
  }
  parts.push('"');
  return parts.join('');
}

function parseError(text, message) {
  return builtinError(NAME, `parsing time ${quote(text)}: ${message}`);
}

function cannotParse(text, rest, field) {
  return builtinError(NAME, `parsing time ${quote(text)} as "${LAYOUT}": cannot parse ${quote(rest)} as "${field}"`);
}

// The template allows one or two hour digits and checks the month before the day.
const FIELDS = [
  ['', '2006', /^[0-9]{4}/],
  ['-', '01', /^[0-9]{2}/, 'month', 1, 12],
  ['-', '02', /^[0-9]{2}/],
  ['T', '15', /^[0-9]{1,2}/, 'hour', 0, 23],
  [':', '04', /^[0-9]{2}/, 'minute', 0, 59],
  [':', '05', /^[0-9]{2}/, 'second', 0, 59],
];

function clockFields(text) {
  const fields = [];
  let pos = 0;
  for (const [separator, field, digits, name, min, max] of FIELDS) {
    if (!text.startsWith(separator, pos)) throw cannotParse(text, text.slice(pos), separator);
    pos += separator.length;
    const match = digits.exec(text.slice(pos));
    if (match === null) throw cannotParse(text, text.slice(pos), field);
    const value = Number(match[0]);
    if (name !== undefined && (value < min || value > max)) throw parseError(text, `${name} out of range`);
    fields.push(value);
    pos += match[0].length;
  }
  return { fields, rest: text.slice(pos) };
}

function zoneOffset(text, zone) {
  if (zone.startsWith('Z')) {
    if (zone.length > 1) throw parseError(text, `extra text: ${quote(zone.slice(1))}`);
    return 0;
  }

  // Go reads six bytes before checking the numeric zone, and range errors precede sign errors.
  const offset = /^([\x00-\x7f])([0-9]{2}):/.exec(zone);
  const minutesText = zone.slice(4, 6);
  if (!offset || minutesText.length === 0 || (minutesText.length === 1 && minutesText.charCodeAt(0) < 128)) {
    throw cannotParse(text, zone, 'Z07:00');
  }
  const hours = Number(offset[2]);
  const minutes = /^[0-9]{2}$/.test(minutesText) ? Number(minutesText) : undefined;
  if (minutes > 60) throw parseError(text, 'time zone offset minute out of range');
  if (hours > 24) throw parseError(text, 'time zone offset hour out of range');
  const sign = offset[1];
  if (minutes === undefined || (sign !== '+' && sign !== '-')) throw cannotParse(text, zone, 'Z07:00');
  if (zone.length > 6) throw parseError(text, `extra text: ${quote(zone.slice(6))}`);
  return (sign === '-' ? -1 : 1) * (hours * 60 + minutes);
}

function parseRFC3339([arg]) {
  const text = operandOf(NAME, 1, arg, 'string').toWellFormed();
  const { fields: [year, month, day, hour, minute, second], rest } = clockFields(text);
  const fraction = /^[.,]([0-9]+)/.exec(rest);
  const nanos = fraction === null ? 0n : BigInt(fraction[1].slice(0, 9).padEnd(9, '0'));
  const zone = fraction === null ? rest : rest.slice(fraction[0].length);
  const offset = zoneOffset(text, zone);

  const monthStart = daysBeforeMonth(year, month);
  if (day === 0 || day > daysBeforeMonth(year, month + 1) - monthStart) {
    throw parseError(text, 'day out of range');
  }

  const unixDay = BigInt(daysBeforeYear(year) + monthStart + day - 1) - EPOCH_DAY;
  const seconds = (hour * 60 + minute - offset) * 60 + second;
  const ns = unixDay * NS_PER_DAY + BigInt(seconds) * NS_PER_SECOND + nanos;
  if (ns < MIN_NS || ns > MAX_NS) throw builtinError(NAME, 'time outside of valid range');
  return num(ns);
}

defineBuiltin(NAME, { fn: parseRFC3339 });
