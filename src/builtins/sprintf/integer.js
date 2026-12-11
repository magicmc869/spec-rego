import { numberSign, pad, quoted } from './text.js';

const RADIX = { b: 2, o: 8, O: 8, d: 10, v: 10, s: 10, x: 16, X: 16 };
const PREFIX = { b: '0b', o: '0', O: '0', x: '0x', X: '0X' };

function integerPrefix(verb, sharp, big, digits) {
  let prefix = sharp ? (PREFIX[verb] ?? '') : '';
  if (prefix === '0' && !big && digits.startsWith('0')) prefix = '';
  if (verb === 'O') return big ? '0o' : '0o' + prefix;
  return prefix;
}

export function formatInteger(value, verb, spec, big) {
  if (value === 0n && spec.precision === 0) return pad('', { ...spec, zero: false });
  const negative = value < 0n;
  const sign = numberSign(negative, spec);
  const magnitude = negative ? -value : value;
  let digits = magnitude.toString(RADIX[verb]);
  if (verb === 'X') digits = digits.toUpperCase();
  const zeroWidth = spec.zero && !spec.left && spec.precision === undefined ? spec.width ?? 0 : 0;
  // big.Int counts the radix prefix toward the zero-padded width. int64 adds it afterward.
  if (big) {
    const prefix = integerPrefix(verb, spec.sharp, true, digits);
    const count = spec.precision ?? zeroWidth - sign.length - prefix.length;
    return pad(sign + prefix + digits.padStart(count, '0'), { ...spec, zero: false });
  }
  digits = digits.padStart(spec.precision ?? zeroWidth - sign.length, '0');
  const prefix = integerPrefix(verb, spec.sharp, false, digits);
  return pad(sign + prefix + digits, { ...spec, zero: false });
}

function rune(value) {
  if (value < 0n || value > 0x10ffffn || value >= 0xd800n && value <= 0xdfffn) return '\ufffd';
  return String.fromCodePoint(Number(value));
}

function unicode(value, spec) {
  const unsigned = BigInt.asUintN(64, value);
  const digits = unsigned.toString(16).toUpperCase().padStart(Math.max(4, spec.precision ?? 0), '0');
  const point = spec.sharp && unsigned <= 0x10ffffn ? String.fromCodePoint(Number(unsigned)) : '';
  const display = /^[ \p{L}\p{M}\p{N}\p{P}\p{S}]$/u.test(point);
  return pad(`U+${digits}` + (display ? ` '${point}'` : ''), { ...spec, zero: false });
}

function quotedRune(value, ascii) {
  const ch = rune(value);
  if (ch === '"') return `'"'`;
  if (ch === "'") return "'\\''";
  return "'" + quoted(ch, ascii).slice(1, -1) + "'";
}

export function formatRune(value, verb, spec) {
  if (verb === 'U') return unicode(value, spec);
  const text = verb === 'q' ? quotedRune(value, spec.plus) : rune(value);
  return pad(text, spec);
}
