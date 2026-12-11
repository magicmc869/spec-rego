import { builtinError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const HEX = '0123456789abcdef';
const MIN_UTF8_RUNE = [0, 0, 0x80, 0x800, 0x10000];

function utf8Bytes(text) {
  const bytes = new Uint8Array(text.length * 3);
  let written = 0;
  for (const char of text) {
    const rune = char.codePointAt(0);
    if (rune < 0x80) {
      bytes[written++] = rune;
      continue;
    }
    if (rune < 0x800) {
      bytes[written++] = 0xc0 | (rune >> 6);
    } else {
      if (rune < 0x10000) {
        bytes[written++] = 0xe0 | (rune >> 12);
      } else {
        bytes[written++] = 0xf0 | (rune >> 18);
        bytes[written++] = 0x80 | ((rune >> 12) & 0x3f);
      }
      bytes[written++] = 0x80 | ((rune >> 6) & 0x3f);
    }
    bytes[written++] = 0x80 | (rune & 0x3f);
  }
  return bytes.subarray(0, written);
}

// Decode one rune at a time, consuming exactly one byte when a sequence is malformed.
function utf8Text(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; ) {
    const lead = bytes[i];
    if (lead < 0x80) {
      text += String.fromCharCode(lead);
      i++;
      continue;
    }
    if (lead < 0xc2 || lead > 0xf4) {
      text += '\ufffd';
      i++;
      continue;
    }
    const width = lead < 0xe0 ? 2 : lead < 0xf0 ? 3 : 4;
    let rune = lead & (0x7f >> width);
    let j = 1;
    for (; j < width && (bytes[i + j] & 0xc0) === 0x80; j++) {
      rune = (rune << 6) | (bytes[i + j] & 0x3f);
    }
    if (j === width && rune >= MIN_UTF8_RUNE[width] && rune <= 0x10ffff && (rune < 0xd800 || rune > 0xdfff)) {
      text += String.fromCodePoint(rune);
      i += width;
    } else {
      text += '\ufffd';
      i++;
    }
  }
  return text;
}

function encodeBase64(text, alphabet, padded) {
  const bytes = utf8Bytes(text);
  let encoded = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = bytes[i + 1] ?? 0;
    const c = bytes[i + 2] ?? 0;
    encoded += alphabet[a >> 2] + alphabet[((a & 3) << 4) | (b >> 4)];
    if (i + 1 < bytes.length) encoded += alphabet[((b & 15) << 2) | (c >> 6)];
    else if (padded) encoded += '=';
    if (i + 2 < bytes.length) encoded += alphabet[c & 63];
    else if (padded) encoded += '=';
  }
  return encoded;
}

function skipNewlines(text, i) {
  while (text[i] === '\r' || text[i] === '\n') i++;
  return i;
}

const invalidBase64 = (offset) => ({ error: `illegal base64 data at input byte ${offset}` });

function decodeBase64(text, alphabet) {
  const bytes = new Uint8Array(Math.floor(text.length * 3 / 4));
  let written = 0;
  let digits = 0;
  let bits = 0;
  // Every accepted character is ASCII, so the index at the first error is also its UTF-8 byte offset.
  for (let i = skipNewlines(text, 0); i < text.length; i = skipNewlines(text, i + 1)) {
    const digit = alphabet.indexOf(text[i]);
    if (digit >= 0) {
      bits = (bits << 6) | digit;
      if (digits > 0) bytes[written++] = (bits >> (6 - 2 * digits)) & 0xff;
      digits = (digits + 1) % 4;
      continue;
    }
    if (text[i] !== '=' || digits < 2) return invalidBase64(i);
    let end = skipNewlines(text, i + 1);
    if (digits === 2) {
      if (end === text.length) return invalidBase64(end);
      if (text[end] !== '=') return invalidBase64(end - 1);
      end = skipNewlines(text, end + 1);
    }
    if (end < text.length) return invalidBase64(end);
    return { bytes: bytes.subarray(0, written) };
  }
  if (digits !== 0) return invalidBase64(text.length - digits);
  return { bytes: bytes.subarray(0, written) };
}

function decodeBase64Url(text) {
  // OPA supplies missing padding by byte length, including any embedded CR or LF.
  if (!text.endsWith('=')) {
    const remainder = utf8Bytes(text).length % 4;
    if (remainder === 1) return { error: `illegal base64url string: ${text}` };
    if (remainder !== 0) text += '='.repeat(4 - remainder);
  }
  return decodeBase64(text, BASE64_URL);
}

/** Return the bytes of a padded or unpadded Base64URL string, or null on malformed input. */
export function base64UrlDecode(text) {
  return decodeBase64Url(text).bytes ?? null;
}

function encodeHex(text) {
  let encoded = '';
  for (const byte of utf8Bytes(text)) encoded += HEX[byte >> 4] + HEX[byte & 15];
  return encoded;
}

function decodeHex(text) {
  const input = utf8Bytes(text);
  const bytes = new Uint8Array(Math.floor(input.length / 2));
  let high = 0;
  for (let i = 0; i < input.length; i++) {
    const byte = input[i];
    const char = String.fromCharCode(byte);
    const digit = HEX.indexOf(char.toLowerCase());
    if (digit === -1) {
      const code = byte.toString(16).toUpperCase().padStart(4, '0');
      const printable = byte === 0x20 || /^[\p{L}\p{M}\p{N}\p{P}\p{S}]$/u.test(char);
      return { error: `encoding/hex: invalid byte: U+${code}${printable ? ` '${char}'` : ''}` };
    }
    if (i % 2 === 0) high = digit << 4;
    else bytes[i >> 1] = high | digit;
  }
  if (input.length % 2 !== 0) return { error: 'encoding/hex: odd length hex string' };
  return { bytes };
}

function registerStringBuiltin(name, fn) {
  defineBuiltin(name, { fn: ([value]) => fn(operandOf(name, 1, value, 'string')) });
}

function registerDecoder(name, decode) {
  registerStringBuiltin(name, (text) => {
    const { bytes, error } = decode(text);
    if (error !== undefined) throw builtinError(name, error);
    return utf8Text(bytes);
  });
}

const decodeStandardBase64 = (text) => decodeBase64(text, BASE64);
registerStringBuiltin('base64.encode', (text) => encodeBase64(text, BASE64, true));
registerDecoder('base64.decode', decodeStandardBase64);
defineBuiltin('base64.is_valid', { fn: ([value]) => typeof value === 'string' && decodeStandardBase64(value).error === undefined });
registerStringBuiltin('base64url.encode', (text) => encodeBase64(text, BASE64_URL, true));
registerStringBuiltin('base64url.encode_no_pad', (text) => encodeBase64(text, BASE64_URL, false));
registerDecoder('base64url.decode', decodeBase64Url);
registerStringBuiltin('hex.encode', encodeHex);
registerDecoder('hex.decode', decodeHex);
