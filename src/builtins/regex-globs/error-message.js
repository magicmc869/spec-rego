import { quote } from '../../core/text.js';

const invalid = 'the input provided is invalid';
const errorType = '*errors.errorString';

function readNumber(cursor, end = cursor.format.length) {
  const start = cursor.pos;
  let value = 0;
  while (cursor.pos < end && /[0-9]/.test(cursor.format[cursor.pos])) {
    if (value > 1_000_000) {
      cursor.pos = end;
      return undefined;
    }
    value = value * 10 + Number(cursor.format[cursor.pos++]);
  }
  return cursor.pos === start ? undefined : value;
}

function readIndex(cursor, directive) {
  if (cursor.format[cursor.pos] !== '[') return false;
  cursor.reordered = true;
  const end = cursor.format.indexOf(']', ++cursor.pos);
  const index = end < 0 ? undefined : readNumber(cursor, end);
  const found = index !== undefined && cursor.pos === end;
  if (end >= 0) cursor.pos = end + 1;
  if (found && index >= 1 && index <= cursor.count) cursor.arg = index - 1;
  else directive.badIndex = true;
  return found;
}

function readSize(cursor, directive, afterIndex, precision) {
  if (cursor.format[cursor.pos] === '*') {
    cursor.pos++;
    if (cursor.arg < cursor.count) cursor.arg++;
    directive.prefix += precision ? '%!(BADPREC)' : '%!(BADWIDTH)';
    return { value: undefined, afterIndex: false };
  }
  const value = readNumber(cursor);
  if (!precision && afterIndex && value !== undefined) directive.badIndex = true;
  return { value: value ?? (precision ? 0 : undefined), afterIndex };
}

function readDirective(cursor) {
  const directive = { flags: '', prefix: '', badIndex: false };
  while (/[#0+ -]/.test(cursor.format[cursor.pos] ?? '')) directive.flags += cursor.format[cursor.pos++];
  const width = readSize(cursor, directive, readIndex(cursor, directive), false);
  let afterIndex = width.afterIndex;
  directive.width = width.value ?? 0;
  if (cursor.format[cursor.pos] === '.' && cursor.pos + 1 < cursor.format.length) {
    cursor.pos++;
    if (afterIndex) directive.badIndex = true;
    const precision = readSize(cursor, directive, readIndex(cursor, directive), true);
    directive.precision = precision.value;
    afterIndex = precision.afterIndex;
  }
  if (!afterIndex) readIndex(cursor, directive);
  const point = cursor.format.codePointAt(cursor.pos);
  directive.verb = point === undefined ? '' : String.fromCodePoint(point);
  cursor.pos += directive.verb.length;
  return directive;
}

function pad(text, { width, flags }) {
  const missing = Math.max(width - [...text].length, 0);
  if (flags.includes('-')) return text + ' '.repeat(missing);
  return (flags.includes('0') ? '0' : ' ').repeat(missing) + text;
}

function shorten(text, precision) {
  return precision === undefined ? text : [...text].slice(0, precision).join('');
}

function quoted(text, flags) {
  if (flags.includes('#') && !/[\x00-\x08\x0a-\x1f`\x7f\ufeff]/u.test(text)) return `\`${text}\``;
  const rendered = quote(text);
  if (!flags.includes('+')) return rendered;
  return rendered.replace(/[^\x00-\x7f]/gu, (rune) => {
    const point = rune.codePointAt(0);
    const hex = point.toString(16);
    return point <= 0xffff ? `\\u${hex.padStart(4, '0')}` : `\\U${hex.padStart(8, '0')}`;
  });
}

function hexString(text, { verb, flags, precision }) {
  // encodeURIComponent exposes the UTF-8 bytes of non-ASCII runes.
  const bytes = Array.from(encodeURIComponent(text).matchAll(/%([0-9A-F]{2})|([^%])/g), ([, hex, ascii]) =>
    hex ?? ascii.charCodeAt(0).toString(16).padStart(2, '0'));
  if (precision !== undefined) bytes.splice(precision);
  if (bytes.length === 0) return '';
  const spaced = flags.includes(' ');
  const prefix = flags.includes('#') ? '0x' : '';
  const body = spaced ? bytes.map((byte) => prefix + byte).join(' ') : prefix + bytes.join('');
  return verb === 'X' ? body.toUpperCase() : body.toLowerCase();
}

function render(directive, arg, isError) {
  const { verb, flags, precision } = directive;
  const short = shorten(arg, precision);
  const sharp = flags.includes('#');
  const type = isError ? errorType : 'string';
  if (verb === 'T') return pad(shorten(type, precision), directive);
  if (verb === 'q') return pad(quoted(short, flags), directive);
  if (verb === 'x' || verb === 'X') return pad(hexString(arg, directive), directive);
  if (verb === 's') return pad(short, directive);
  if (verb === 'v') {
    if (!sharp) return pad(short, directive);
    if (isError) return `&errors.errorString{s:${pad(quote(short), directive)}}`;
    return pad(quoted(short, ''), directive);
  }
  if (verb === 'w' && isError) {
    if (!sharp) return pad(short, directive);
    return `&%!w(errors.errorString=errors.errorString{s:${pad(quote(short), directive)}})`;
  }
  const fallback = verb === 'w' && sharp ? quote(short) : short;
  const badVerb = `%!${verb}(string=${pad(fallback, directive)})`;
  // %p would expose the address of the error inside the reference process.
  if (isError && verb === 'p') return `%!p(${type}=${pad(short, directive)})`;
  return isError ? `&{${badVerb}}` : badVerb;
}

// The upstream error format contains the raw pattern, so a percent sign in
// that pattern can affect how its diagnostic arguments are rendered.
export function formatGlobError(format, args) {
  const cursor = { format, pos: 0, arg: 0, count: args.length + 1, reordered: false };
  const output = [];
  while (cursor.pos < format.length) {
    const percent = format.indexOf('%', cursor.pos);
    if (percent < 0) {
      output.push(format.slice(cursor.pos));
      break;
    }
    output.push(format.slice(cursor.pos, percent));
    cursor.pos = percent + 1;
    const directive = readDirective(cursor);
    const { verb } = directive;
    output.push(directive.prefix);
    if (verb === '') output.push('%!(NOVERB)');
    else if (verb === '%') output.push('%');
    else if (directive.badIndex) output.push(`%!${verb}(BADINDEX)`);
    else if (cursor.arg === cursor.count) output.push(`%!${verb}(MISSING)`);
    else {
      const index = cursor.arg++;
      output.push(render(directive, args[index] ?? invalid, index === args.length));
    }
  }
  if (!cursor.reordered && cursor.arg < cursor.count) {
    const extra = args.slice(cursor.arg).map((arg) => `string=${arg}`);
    extra.push(`${errorType}=${invalid}`);
    output.push(`%!(EXTRA ${extra.join(', ')})`);
  }
  return output.join('');
}
