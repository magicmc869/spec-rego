import { complement, foldRanges, MAX_RUNE, perlClasses, posixClasses, unicodeClass, union } from './charset.js';

const CONTROL = new Map([
  ['a', 7], ['f', 12], ['n', 10], ['r', 13], ['t', 9], ['v', 11],
]);
const OCTAL = /^[0-7]/;
const HEX = /^[0-9A-Fa-f]$/;
const ALNUM = /^[0-9A-Za-z]$/;

function hexadecimal(parser, start) {
  const first = parser.take();
  if (first !== '{') {
    const second = parser.take();
    if (HEX.test(first) && HEX.test(second)) return Number.parseInt(first + second, 16);
  } else {
    let ch = parser.take();
    let value = 0;
    const hasDigit = HEX.test(ch);
    while (HEX.test(ch)) {
      value = value * 16 + Number.parseInt(ch, 16);
      if (value > MAX_RUNE) parser.fail('invalid escape sequence', start);
      ch = parser.take();
    }
    if (hasDigit && ch === '}') return value;
  }
  parser.fail('invalid escape sequence', start);
}

export function escapedRune(parser) {
  const start = parser.pos;
  parser.take();
  const ch = parser.take();
  if (ch === '') parser.fail('trailing backslash at end of expression', parser.pos);
  if (ch === 'x') return hexadecimal(parser, start);
  if (ch === '0' || (OCTAL.test(ch) && OCTAL.test(parser.peek()))) {
    let octal = ch;
    while (octal.length < 3 && OCTAL.test(parser.peek())) octal += parser.take();
    return Number.parseInt(octal, 8);
  }
  if (CONTROL.has(ch)) return CONTROL.get(ch);
  const rune = ch.codePointAt(0);
  if (rune < 128 && !ALNUM.test(ch)) return rune;
  parser.fail('invalid escape sequence', start);
}

function unicodeEscape(parser, ignoreCase) {
  const start = parser.pos;
  parser.take();
  let negate = parser.take() === 'P';
  let name = parser.take();
  if (name === '{') {
    const end = parser.source.indexOf('}', parser.pos);
    if (end < 0) parser.fail('invalid character class range', start, parser.source.length);
    name = parser.source.slice(parser.pos, end);
    parser.pos = end + 1;
  }
  if (name.startsWith('^')) {
    name = name.slice(1);
    negate = !negate;
  }
  const ranges = unicodeClass(name, ignoreCase);
  if (ranges === undefined) parser.fail('invalid character class range', start);
  return negate ? complement(ranges) : ranges;
}

export function classEscape(parser, ignoreCase) {
  const symbol = parser.source[parser.pos + 1];
  if (symbol === 'p' || symbol === 'P') return unicodeEscape(parser, ignoreCase);
  const ranges = perlClasses.get(symbol?.toLowerCase());
  if (ranges === undefined) return undefined;
  parser.pos += 2;
  const folded = ignoreCase ? foldRanges(ranges) : ranges;
  return symbol === symbol.toLowerCase() ? folded : complement(folded);
}

function namedClass(parser, ignoreCase) {
  const start = parser.pos;
  const end = parser.source.indexOf(':]', start + 2);
  if (end < 0) return undefined;
  parser.pos = end + 2;
  const negate = parser.source[start + 2] === '^';
  const name = parser.source.slice(start + (negate ? 3 : 2), end);
  const ranges = posixClasses.get(name);
  if (ranges === undefined) parser.fail('invalid character class range', start);
  const folded = ignoreCase ? foldRanges(ranges) : ranges;
  return negate ? complement(folded) : folded;
}

function classRune(parser, start) {
  if (parser.peek() === '') parser.fail('missing closing ]', start);
  if (parser.peek() === '\\') return escapedRune(parser);
  return parser.take().codePointAt(0);
}

export function bracketClass(parser, ignoreCase) {
  const start = parser.pos++;
  const negate = parser.peek() === '^';
  if (negate) parser.take();
  const sets = [];
  do {
    const itemStart = parser.pos;
    let ranges;
    if (parser.source.startsWith('[:', itemStart)) ranges = namedClass(parser, ignoreCase);
    if (parser.peek() === '\\' && ranges === undefined) ranges = classEscape(parser, ignoreCase);
    if (ranges === undefined) {
      const lo = classRune(parser, start);
      let hi = lo;
      const following = parser.source[parser.pos + 1];
      if (parser.peek() === '-' && following !== undefined && following !== ']') {
        parser.take();
        hi = classRune(parser, start);
        if (hi < lo) parser.fail('invalid character class range', itemStart);
      }
      ranges = [lo, hi];
      if (ignoreCase) ranges = foldRanges(ranges);
    }
    sets.push(ranges);
  } while (parser.peek() !== ']');
  parser.take();
  const ranges = union(sets);
  return negate ? complement(ranges) : ranges;
}
