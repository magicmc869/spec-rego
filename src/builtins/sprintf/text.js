import { quote } from '../../core/text.js';

export function pad(text, { width, left, zero }, length) {
  if (!width || length >= width) return text;
  const count = Math.max(0, width - (length ?? [...text].length));
  return left ? text + ' '.repeat(count) : (zero ? '0' : ' ').repeat(count) + text;
}

export function numberSign(negative, { plus, space }) {
  if (negative) return '-';
  if (plus) return '+';
  return space ? ' ' : '';
}

export function padSigned(sign, digits, spec) {
  if (sign && spec.zero && !spec.left) {
    return sign + pad(digits, { ...spec, width: (spec.width ?? 0) - 1 }, digits.length);
  }
  return pad(sign + digits, spec, sign.length + digits.length);
}

export function quoted(text, ascii) {
  const result = quote(text);
  if (!ascii) return result;
  return result.replace(/[^\x00-\x7f]/gu, (ch) => {
    const code = ch.codePointAt(0);
    return code > 0xffff ? `\\U${code.toString(16).padStart(8, '0')}`
      : `\\u${code.toString(16).padStart(4, '0')}`;
  });
}

function utf8Bytes(point) {
  if (point <= 0x7f) return [point];
  if (point <= 0x7ff) return [0xc0 | (point >> 6), 0x80 | (point & 63)];
  if (point <= 0xffff) return [0xe0 | (point >> 12), 0x80 | ((point >> 6) & 63), 0x80 | (point & 63)];
  return [0xf0 | (point >> 18), 0x80 | ((point >> 12) & 63), 0x80 | ((point >> 6) & 63), 0x80 | (point & 63)];
}

function hexString(text, verb, { sharp, space, precision = Infinity }) {
  const hex = [];
  for (const ch of text) {
    if (hex.length >= precision) break;
    const bytes = utf8Bytes(ch.codePointAt(0)).slice(0, precision - hex.length);
    for (const byte of bytes) hex.push(byte.toString(16).padStart(2, '0'));
  }
  if (hex.length === 0) return '';
  const prefix = sharp ? '0x' : '';
  const result = prefix + hex.join(space ? ` ${prefix}` : '');
  return verb === 'X' ? result.toUpperCase() : result;
}

export function formatString(text, verb, spec) {
  if (verb === 'x' || verb === 'X') {
    const hex = hexString(text, verb, spec);
    return pad(hex, spec, hex.length);
  }
  const value = spec.precision === undefined ? text : [...text].slice(0, spec.precision).join('');
  if (verb === 'q' && spec.sharp && !/[\x00-\x08\x0a-\x1f\x60\x7f\ufeff]/u.test(value)) {
    return pad('`' + value + '`', spec);
  }
  if (verb === 'q' || verb === 'v' && spec.sharpV) return pad(quoted(value, spec.plus), spec);
  return pad(value, spec);
}
