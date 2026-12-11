import { civilOf } from '../time-rfc3339.js';
import { chunks, fractionWidth, MONTHS, WEEKDAYS } from './layout.js';

const pad = (value, width, fill = '0') => String(value).padStart(width, fill);

function formatFraction(nanos, token) {
  const digits = pad(nanos, 9).slice(0, fractionWidth(token));
  const fraction = token[1] === '9' ? digits.replace(/0+$/, '') : digits;
  return token[1] === '0' || fraction !== '' ? token[0] + fraction : '';
}

function replacements({ year, month, day, hour, minute, second, weekday, yday }) {
  const monthName = MONTHS[month - 1];
  const weekdayName = WEEKDAYS[weekday];
  const hour12 = hour % 12 || 12;
  const meridiem = hour < 12 ? 'AM' : 'PM';
  return {
    '2006': pad(year, 4), '06': pad(year % 100, 2),
    January: monthName, Jan: monthName.slice(0, 3), '1': month, '01': pad(month, 2),
    Monday: weekdayName, Mon: weekdayName.slice(0, 3),
    '2': day, '_2': pad(day, 2, ' '), '02': pad(day, 2),
    '__2': pad(yday, 3, ' '), '002': pad(yday, 3),
    '15': pad(hour, 2), '3': hour12, '03': pad(hour12, 2),
    '4': minute, '04': pad(minute, 2), '5': second, '05': pad(second, 2),
    PM: meridiem, pm: meridiem.toLowerCase(), MST: 'UTC',
  };
}

function formatToken(token, fields, nanos) {
  if (token[0] === 'Z') return 'Z';
  if (token[0] === '-') return '+00' + token.slice(3);
  if (token[0] === '.' || token[0] === ',') return formatFraction(nanos, token);
  return fields[token];
}

export function formatLayout(layout, ns) {
  const civil = civilOf(ns);
  const fields = replacements(civil);
  const output = [];
  for (const { literal, token } of chunks(layout)) {
    output.push(literal);
    if (token) output.push(formatToken(token, fields, civil.nanos));
  }
  return output.join('');
}
