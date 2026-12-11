const NAMED_LAYOUTS = new Map([
  ['ANSIC', 'Mon Jan _2 15:04:05 2006'],
  ['UnixDate', 'Mon Jan _2 15:04:05 MST 2006'],
  ['RubyDate', 'Mon Jan 02 15:04:05 -0700 2006'],
  ['RFC822', '02 Jan 06 15:04 MST'],
  ['RFC822Z', '02 Jan 06 15:04 -0700'],
  ['RFC850', 'Monday, 02-Jan-06 15:04:05 MST'],
  ['RFC1123', 'Mon, 02 Jan 2006 15:04:05 MST'],
  ['RFC1123Z', 'Mon, 02 Jan 2006 15:04:05 -0700'],
  ['RFC3339', '2006-01-02T15:04:05Z07:00'],
  ['RFC3339Nano', '2006-01-02T15:04:05.999999999Z07:00'],
]);

export const DEFAULT_LAYOUT = NAMED_LAYOUTS.get('RFC3339Nano');
export const resolveLayout = (layout) => NAMED_LAYOUTS.get(layout) ?? layout;
export const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Go prefers longer tokens at the same position. Short English names have a
// lowercase-letter guard, and _2006 is an underscore followed by a year.
const TOKEN = /January|Jan(?![a-z])|Monday|Mon(?![a-z])|MST|2006|__2|_2(?!006)|002|0[1-6]|15|[1-5]|PM|pm|[-Z]07(?::00(?::00)?|0000|00)?|[.,](?:0+|9+)(?![0-9])/g;

export function* chunks(layout) {
  let end = 0;
  for (const match of layout.matchAll(TOKEN)) {
    yield { literal: layout.slice(end, match.index), token: match[0] };
    end = match.index + match[0].length;
  }
  yield { literal: layout.slice(end), token: '' };
}

export const fractionWidth = (token) => (token.length - 1) & 0xfff;
