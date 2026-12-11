import { operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { digest } from './hashes.js';
import { SHA512_BLOCK_BYTES, sha512FamilyDigest } from './hmac/sha512.js';

const UTF8_PREFIX = [0, 0, 0xc0, 0xe0, 0xf0];

function utf8Bytes(text) {
  const bytes = new Uint8Array(3 * text.length);
  let pos = 0;
  for (const char of text.toWellFormed()) {
    const point = char.codePointAt(0);
    let width = 1;
    if (point > 0x7f) width++;
    if (point > 0x7ff) width++;
    if (point > 0xffff) width++;

    let remaining = point;
    for (let i = width - 1; i > 0; i--) {
      bytes[pos + i] = 0x80 | (remaining & 0x3f);
      remaining >>>= 6;
    }
    bytes[pos] = UTF8_PREFIX[width] | remaining;
    pos += width;
  }
  return bytes.subarray(0, pos);
}

/** Returns the raw HMAC of the Uint8Array message with the Uint8Array key. */
export function hmac(algorithm, key, message) {
  const sha512Family = algorithm === 'sha384' || algorithm === 'sha512';
  const blockSize = sha512Family ? SHA512_BLOCK_BYTES : 64;
  const hash = sha512Family ? sha512FamilyDigest : digest;
  const blockKey = key.length > blockSize ? hash(algorithm, key) : key;

  // RFC 2104 uses distinct inner and outer pads over the zero-padded key.
  const inner = new Uint8Array(blockSize + message.length);
  for (let i = 0; i < blockSize; i++) {
    inner[i] = (blockKey[i] ?? 0) ^ 0x36;
  }
  inner.set(message, blockSize);
  const innerDigest = hash(algorithm, inner);

  const outer = new Uint8Array(blockSize + innerDigest.length);
  for (let i = 0; i < blockSize; i++) {
    outer[i] = (blockKey[i] ?? 0) ^ 0x5c;
  }
  outer.set(innerDigest, blockSize);
  return hash(algorithm, outer);
}

for (const algorithm of ['md5', 'sha1', 'sha256', 'sha512']) {
  const name = `crypto.hmac.${algorithm}`;
  defineBuiltin(name, {
    fn([message, key]) {
      const messageText = operandOf(name, 1, message, 'string');
      const keyText = operandOf(name, 2, key, 'string');
      const mac = hmac(algorithm, utf8Bytes(keyText), utf8Bytes(messageText));
      return Array.from(mac, (byte) => byte.toString(16).padStart(2, '0')).join('');
    },
  });
}

const equalName = 'crypto.hmac.equal';
defineBuiltin(equalName, {
  fn([left, right]) {
    const leftText = operandOf(equalName, 1, left, 'string');
    const rightText = operandOf(equalName, 2, right, 'string');
    const leftBytes = utf8Bytes(leftText);
    const rightBytes = utf8Bytes(rightText);
    if (leftBytes.length !== rightBytes.length) return false;

    // Visit every byte when the lengths match, regardless of where the strings differ.
    let differences = 0;
    for (let i = 0; i < leftBytes.length; i++) differences |= leftBytes[i] ^ rightBytes[i];
    return differences === 0;
  },
});
