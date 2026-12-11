import { builtinError } from '../../core/operands.js';
import { quote } from '../../core/text.js';

const hexByte = (byte) => byte.toString(16).padStart(2, '0');

export function escapeQuery(text) {
  return encodeURIComponent(text).replace(/[!'()*]|%20/g, (part) => (
    part === '%20' ? '+' : `%${hexByte(part.charCodeAt(0)).toUpperCase()}`
  ));
}

const fromHex = (digits) => String.fromCharCode(parseInt(digits, 16));

// A byte string uses one JS code unit per UTF-8 byte. ASCII needs no conversion.
function utf8Bytes(text) {
  return text.replace(/[^\x00-\x7f]+/g, (run) => (
    encodeURIComponent(run.toWellFormed()).replace(/%([0-9a-f]{2})/gi, (_, digits) => fromHex(digits))
  ));
}

// Match complete UTF-8 sequences first. Any remaining high byte is an individual decoding error.
const UTF8_SEQUENCE = /[\xc2-\xdf][\x80-\xbf]|(?:\xe0[\xa0-\xbf]|[\xe1-\xec\xee-\xef][\x80-\xbf]|\xed[\x80-\x9f])[\x80-\xbf]|(?:\xf0[\x90-\xbf]|[\xf1-\xf3][\x80-\xbf]|\xf4[\x80-\x8f])[\x80-\xbf]{2}|[\x80-\xff]/g;

function runeOf(bytes) {
  let codePoint = bytes.charCodeAt(0) & (0x7f >> bytes.length);
  for (let i = 1; i < bytes.length; i += 1) codePoint = (codePoint << 6) | (bytes.charCodeAt(i) & 0x3f);
  return String.fromCodePoint(codePoint);
}

export function utf8Text(bytes) {
  return bytes.replace(UTF8_SEQUENCE, (match) => match.length === 1 ? '\ufffd' : runeOf(match));
}

// Go quotes the first three bytes of a malformed escape, including any truncated UTF-8 bytes.
function quoteEscape(bytes) {
  let result = '';
  let start = 0;
  for (const match of bytes.matchAll(UTF8_SEQUENCE)) {
    result += quote(bytes.slice(start, match.index)).slice(1, -1);
    const run = match[0];
    result += run.length === 1 ? `\\x${hexByte(run.charCodeAt(0))}` : quote(runeOf(run)).slice(1, -1);
    start = match.index + run.length;
  }
  return `"${result}${quote(bytes.slice(start)).slice(1)}`;
}

export function unescapeBytes(text, name) {
  const invalid = /%(?![0-9a-f]{2})/i.exec(text);
  if (invalid) {
    const bytes = utf8Bytes(text.slice(invalid.index, invalid.index + 4)).slice(0, 3);
    throw builtinError(name, `invalid URL escape ${quoteEscape(bytes)}`);
  }
  return utf8Bytes(text).replace(/%([0-9a-f]{2})|\+/gi, (_, digits) => digits === undefined ? ' ' : fromHex(digits));
}
