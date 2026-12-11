import { quote } from '../../core/text.js';

// Each code unit represents one UTF-8 byte. Match a complete common-case
// sequence, then let decodeURIComponent reject overlong or out-of-range runes.
const UTF8_SEQUENCE = /[\xc2-\xdf][\x80-\xbf]|[\xe0-\xef][\x80-\xbf]{2}|[\xf0-\xf4][\x80-\xbf]{3}/g;

export function encodeOctets(text) {
  return encodeURIComponent(text).replace(/%([0-9A-F]{2})/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));
}

export function escapeByte(byte) {
  return '%' + byte.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0');
}

// Go consumes one byte for each decoding error. Advance by a single byte
// even if an otherwise well-shaped sequence encodes an invalid rune.
function mapOctets(octets, rune, invalidByte) {
  const parts = [];
  let start = 0;
  for (const sequence of octets.matchAll(UTF8_SEQUENCE)) {
    let decoded;
    try {
      decoded = decodeURIComponent(Array.from(sequence[0], escapeByte).join(''));
    } catch {
      continue;
    }
    parts.push(mapUnmatched(octets.slice(start, sequence.index), rune, invalidByte), rune(decoded));
    start = sequence.index + sequence[0].length;
  }
  parts.push(mapUnmatched(octets.slice(start), rune, invalidByte));
  return parts.join('');
}

function mapUnmatched(octets, rune, invalidByte) {
  return octets.replace(/[^\x80-\xff]+|[\x80-\xff]/g, (part) => (
    part.charCodeAt(0) < 128 ? rune(part) : invalidByte(part)
  ));
}

const identity = (text) => text;
const quoteBody = (text) => quote(text).slice(1, -1);
const quoteByte = (byte) => '\\x' + byte.charCodeAt(0).toString(16);

export function decodeOctets(octets) {
  return mapOctets(octets, identity, () => '\ufffd');
}

export function quoteOctets(octets) {
  return '"' + mapOctets(octets, quoteBody, quoteByte) + '"';
}
