import { builtinError } from '../../core/operands.js';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const PADDING = 0x3d;

export function utf8(text) {
  const bytes = encodeURIComponent(text.toWellFormed()).replace(/%([\dA-F]{2})/g, (_, hex) =>
    String.fromCharCode(Number.parseInt(hex, 16)));
  return Uint8Array.from(bytes, (byte) => byte.charCodeAt(0));
}

function paddedSignature(name, text) {
  const bytes = utf8(text);
  if (bytes.at(-1) === PADDING || bytes.length % 4 === 0) return bytes;
  const padding = 4 - bytes.length % 4;
  if (padding === 3) throw builtinError(name, `illegal base64url string: ${text}`);

  const padded = new Uint8Array(bytes.length + padding);
  padded.set(bytes);
  padded.fill(PADDING, bytes.length);
  return padded;
}

function skipNewlines(bytes, position) {
  while (bytes[position] === 0x0d || bytes[position] === 0x0a) position++;
  return position;
}

export function decodeSignature(name, text) {
  const bytes = paddedSignature(name, text);
  const decoded = new Uint8Array(3 * (bytes.length / 4));
  const invalid = (offset) => builtinError(name, `illegal base64 data at input byte ${offset}`);
  let position = 0;
  let length = 0;
  let digits = 0;
  let bits = 0;

  // OPA counts CR and LF when adding padding, then ignores them during decoding.
  for (;;) {
    position = skipNewlines(bytes, position);
    if (position === bytes.length) {
      if (digits !== 0) throw invalid(position - digits);
      break;
    }
    if (bytes[position] === PADDING) {
      if (digits < 2) throw invalid(position);
      position = skipNewlines(bytes, position + 1);
      if (digits === 2) {
        if (position === bytes.length) throw invalid(position);
        if (bytes[position] !== PADDING) throw invalid(position - 1);
        position = skipNewlines(bytes, position + 1);
      }
      if (position !== bytes.length) throw invalid(position);
      break;
    }

    const digit = ALPHABET.indexOf(String.fromCharCode(bytes[position]));
    if (digit === -1) throw invalid(position);
    position++;
    digits = (digits + 1) % 4;
    bits = (bits << 6) | digit;
    if (digits !== 1) decoded[length++] = bits >>> ((digits * 6) % 8);
  }
  return decoded.subarray(0, length);
}
