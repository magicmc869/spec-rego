import { operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';

const BLOCK_BYTES = 64;
const MD5_INITIAL = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
const SHA1_INITIAL = [...MD5_INITIAL, 0xc3d2e1f0];
const SHA256_INITIAL = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
];

const MD5_ROTATIONS = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
const MD5_CONSTANTS = [
  0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
  0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
  0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
  0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
  0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
  0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
  0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
  0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
];
const SHA1_CONSTANTS = [0x5a827999, 0x6ed9eba1, 0x8f1bbcdc, 0xca62c1d6];
const SHA256_CONSTANTS = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

const rotateLeft = (word, bits) => (word << bits) | (word >>> (32 - bits));
const rotateRight = (word, bits) => (word >>> bits) | (word << (32 - bits));
const choose = (x, y, z) => (x & y) | (~x & z);
const parity = (x, y, z) => x ^ y ^ z;
const majority = (x, y, z) => (x & y) | (x & z) | (y & z);
const SHA1_FUNCTIONS = [choose, parity, majority, parity];

// RFC 1321 §3.4 specifies four rounds of sixteen operations.
function compressMd5(state, words) {
  let [a, b, c, d] = state;
  for (let i = 0; i < MD5_CONSTANTS.length; i++) {
    let mixed, index;
    if (i < 16) {
      mixed = choose(b, c, d);
      index = i;
    } else if (i < 32) {
      mixed = choose(d, b, c);
      index = (5 * i + 1) % 16;
    } else if (i < 48) {
      mixed = parity(b, c, d);
      index = (3 * i + 5) % 16;
    } else {
      mixed = c ^ (b | ~d);
      index = (7 * i) % 16;
    }
    const rotation = MD5_ROTATIONS[(i >>> 4) * 4 + i % 4];
    const next = (b + rotateLeft(a + mixed + MD5_CONSTANTS[i] + words[index], rotation)) >>> 0;
    a = d;
    d = c;
    c = b;
    b = next;
  }
  return [a, b, c, d];
}

// FIPS 180-4 §6.1, SHA-1 message schedule and compression.
function compressSha1(state, words) {
  for (let i = 16; i < 80; i++) {
    words[i] = rotateLeft(words[i - 3] ^ words[i - 8] ^ words[i - 14] ^ words[i - 16], 1);
  }
  let [a, b, c, d, e] = state;
  for (let i = 0; i < 80; i++) {
    const round = Math.floor(i / 20);
    const mixed = SHA1_FUNCTIONS[round](b, c, d);
    const next = (rotateLeft(a, 5) + mixed + e + SHA1_CONSTANTS[round] + words[i]) >>> 0;
    e = d;
    d = c;
    c = rotateLeft(b, 30);
    b = a;
    a = next;
  }
  return [a, b, c, d, e];
}

// FIPS 180-4 §6.2, SHA-256 message schedule and compression.
function compressSha256(state, words) {
  for (let i = 16; i < 64; i++) {
    const x = words[i - 15];
    const y = words[i - 2];
    const sigma0 = rotateRight(x, 7) ^ rotateRight(x, 18) ^ (x >>> 3);
    const sigma1 = rotateRight(y, 17) ^ rotateRight(y, 19) ^ (y >>> 10);
    words[i] = words[i - 16] + sigma0 + words[i - 7] + sigma1;
  }
  let [a, b, c, d, e, f, g, h] = state;
  for (let i = 0; i < SHA256_CONSTANTS.length; i++) {
    const sum1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
    const sum0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
    const t1 = h + sum1 + choose(e, f, g) + SHA256_CONSTANTS[i] + words[i];
    const t2 = sum0 + majority(a, b, c);
    h = g;
    g = f;
    f = e;
    e = (d + t1) >>> 0;
    d = c;
    c = b;
    b = a;
    a = (t1 + t2) >>> 0;
  }
  return [a, b, c, d, e, f, g, h];
}

const ALGORITHMS = new Map([
  ['md5', { initial: MD5_INITIAL, compress: compressMd5, littleEndian: true, scheduleSize: 16 }],
  ['sha1', { initial: SHA1_INITIAL, compress: compressSha1, littleEndian: false, scheduleSize: 80 }],
  ['sha256', { initial: SHA256_INITIAL, compress: compressSha256, littleEndian: false, scheduleSize: 64 }],
]);

function compressBlocks(view, limit, state, words, compress, littleEndian) {
  for (let offset = 0; offset < limit; offset += BLOCK_BYTES) {
    for (let i = 0; i < 16; i++) words[i] = view.getUint32(offset + 4 * i, littleEndian);
    const working = compress(state, words);
    // Assigning to Uint32Array reduces each accumulated word modulo 2^32.
    for (let i = 0; i < state.length; i++) state[i] += working[i];
  }
}

/** Returns the raw MD5, SHA-1 or SHA-256 digest of a Uint8Array. */
export function digest(algorithm, bytes) {
  const config = ALGORITHMS.get(algorithm);
  if (config === undefined) throw new RangeError(`Unsupported hash algorithm: ${algorithm}`);
  const { initial, compress, littleEndian, scheduleSize } = config;
  const state = Uint32Array.from(initial);
  const words = new Uint32Array(scheduleSize);
  const remaining = bytes.length % BLOCK_BYTES;
  const fullLength = bytes.length - remaining;
  const message = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  compressBlocks(message, fullLength, state, words, compress, littleEndian);

  // Append a one bit, zero padding, and the original bit length as a 64-bit word.
  const tail = new Uint8Array(remaining < BLOCK_BYTES - 8 ? BLOCK_BYTES : 2 * BLOCK_BYTES);
  tail.set(bytes.subarray(fullLength));
  tail[remaining] = 0x80;
  const padding = new DataView(tail.buffer);
  const lengthOffset = tail.length - 8;
  padding.setUint32(lengthOffset + (littleEndian ? 0 : 4), bytes.length * 8, littleEndian);
  padding.setUint32(lengthOffset + (littleEndian ? 4 : 0), Math.floor(bytes.length / 0x20000000), littleEndian);
  compressBlocks(padding, tail.length, state, words, compress, littleEndian);

  const result = new Uint8Array(state.byteLength);
  const output = new DataView(result.buffer);
  for (let i = 0; i < state.length; i++) output.setUint32(4 * i, state[i], littleEndian);
  return result;
}

function utf8(text) {
  // Each UTF-16 unit needs at most three bytes. A surrogate pair uses four together.
  const bytes = new Uint8Array(text.length * 3);
  let offset = 0;
  for (const char of text.toWellFormed()) {
    const codePoint = char.codePointAt(0);
    if (codePoint <= 0x7f) {
      bytes[offset++] = codePoint;
      continue;
    }
    if (codePoint <= 0x7ff) {
      bytes[offset++] = 0xc0 | (codePoint >>> 6);
    } else {
      if (codePoint <= 0xffff) {
        bytes[offset++] = 0xe0 | (codePoint >>> 12);
      } else {
        bytes[offset++] = 0xf0 | (codePoint >>> 18);
        bytes[offset++] = 0x80 | ((codePoint >>> 12) & 0x3f);
      }
      bytes[offset++] = 0x80 | ((codePoint >>> 6) & 0x3f);
    }
    bytes[offset++] = 0x80 | (codePoint & 0x3f);
  }
  return bytes.subarray(0, offset);
}

for (const algorithm of ALGORITHMS.keys()) {
  const name = `crypto.${algorithm}`;
  defineBuiltin(name, {
    fn([value]) {
      const text = operandOf(name, 1, value, 'string');
      const bytes = digest(algorithm, utf8(text));
      return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    },
  });
}
