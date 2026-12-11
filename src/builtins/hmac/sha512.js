export const SHA512_BLOCK_BYTES = 128;
const WORD_BYTES = 8;
const LENGTH_BYTES = 16;

// Initial words and round constants from FIPS 180-4, sections 5.3 and 4.2.3.
const SHA512_INITIAL = [
  0x6a09e667f3bcc908n, 0xbb67ae8584caa73bn, 0x3c6ef372fe94f82bn, 0xa54ff53a5f1d36f1n,
  0x510e527fade682d1n, 0x9b05688c2b3e6c1fn, 0x1f83d9abfb41bd6bn, 0x5be0cd19137e2179n,
];
const SHA384_INITIAL = [
  0xcbbb9d5dc1059ed8n, 0x629a292a367cd507n, 0x9159015a3070dd17n, 0x152fecd8f70e5939n,
  0x67332667ffc00b31n, 0x8eb44a8768581511n, 0xdb0c2e0d64f98fa7n, 0x47b5481dbefa4fa4n,
];
const ROUND_CONSTANTS = [
  0x428a2f98d728ae22n, 0x7137449123ef65cdn, 0xb5c0fbcfec4d3b2fn, 0xe9b5dba58189dbbcn,
  0x3956c25bf348b538n, 0x59f111f1b605d019n, 0x923f82a4af194f9bn, 0xab1c5ed5da6d8118n,
  0xd807aa98a3030242n, 0x12835b0145706fben, 0x243185be4ee4b28cn, 0x550c7dc3d5ffb4e2n,
  0x72be5d74f27b896fn, 0x80deb1fe3b1696b1n, 0x9bdc06a725c71235n, 0xc19bf174cf692694n,
  0xe49b69c19ef14ad2n, 0xefbe4786384f25e3n, 0x0fc19dc68b8cd5b5n, 0x240ca1cc77ac9c65n,
  0x2de92c6f592b0275n, 0x4a7484aa6ea6e483n, 0x5cb0a9dcbd41fbd4n, 0x76f988da831153b5n,
  0x983e5152ee66dfabn, 0xa831c66d2db43210n, 0xb00327c898fb213fn, 0xbf597fc7beef0ee4n,
  0xc6e00bf33da88fc2n, 0xd5a79147930aa725n, 0x06ca6351e003826fn, 0x142929670a0e6e70n,
  0x27b70a8546d22ffcn, 0x2e1b21385c26c926n, 0x4d2c6dfc5ac42aedn, 0x53380d139d95b3dfn,
  0x650a73548baf63den, 0x766a0abb3c77b2a8n, 0x81c2c92e47edaee6n, 0x92722c851482353bn,
  0xa2bfe8a14cf10364n, 0xa81a664bbc423001n, 0xc24b8b70d0f89791n, 0xc76c51a30654be30n,
  0xd192e819d6ef5218n, 0xd69906245565a910n, 0xf40e35855771202an, 0x106aa07032bbd1b8n,
  0x19a4c116b8d2d0c8n, 0x1e376c085141ab53n, 0x2748774cdf8eeb99n, 0x34b0bcb5e19b48a8n,
  0x391c0cb3c5c95a63n, 0x4ed8aa4ae3418acbn, 0x5b9cca4f7763e373n, 0x682e6ff3d6b2b8a3n,
  0x748f82ee5defb2fcn, 0x78a5636f43172f60n, 0x84c87814a1f0ab72n, 0x8cc702081a6439ecn,
  0x90befffa23631e28n, 0xa4506cebde82bde9n, 0xbef9a3f7b2c67915n, 0xc67178f2e372532bn,
  0xca273eceea26619cn, 0xd186b8c721c0c207n, 0xeada7dd6cde0eb1en, 0xf57d4f7fee6ed178n,
  0x06f067aa72176fban, 0x0a637dc5a2c898a6n, 0x113f9804bef90daen, 0x1b710b35131c471bn,
  0x28db77f523047d84n, 0x32caab7b40c72493n, 0x3c9ebe0a15c9bebcn, 0x431d67c49c100d4cn,
  0x4cc5d4becb3e42b6n, 0x597f299cfc657e2an, 0x5fcb6fab3ad6faecn, 0x6c44198c4a475817n,
];

const word = (value) => BigInt.asUintN(64, value);
const rotateRight = (value, amount) => (value >> amount) | word(value << (64n - amount));
const choose = (x, y, z) => (x & y) ^ (~x & z);
const majority = (x, y, z) => (x & y) ^ (x & z) ^ (y & z);

function fillSchedule(schedule, view, offset) {
  for (let i = 0; i < 16; i++) {
    schedule[i] = view.getBigUint64(offset + WORD_BYTES * i);
  }
  for (let i = 16; i < schedule.length; i++) {
    const x = schedule[i - 15];
    const y = schedule[i - 2];
    const sigma0 = rotateRight(x, 1n) ^ rotateRight(x, 8n) ^ (x >> 7n);
    const sigma1 = rotateRight(y, 19n) ^ rotateRight(y, 61n) ^ (y >> 6n);
    schedule[i] = schedule[i - 16] + sigma0 + schedule[i - 7] + sigma1;
  }
}

function compress(state, schedule) {
  let [a, b, c, d, e, f, g, h] = state;
  for (let i = 0; i < schedule.length; i++) {
    const sum0 = rotateRight(a, 28n) ^ rotateRight(a, 34n) ^ rotateRight(a, 39n);
    const sum1 = rotateRight(e, 14n) ^ rotateRight(e, 18n) ^ rotateRight(e, 41n);
    const t1 = h + sum1 + choose(e, f, g) + ROUND_CONSTANTS[i] + schedule[i];
    const t2 = sum0 + majority(a, b, c);
    [a, b, c, d, e, f, g, h] = [word(t1 + t2), a, b, c, word(d + t1), e, f, g];
  }

  const working = [a, b, c, d, e, f, g, h];
  // Typed array assignments in the schedule and state reduce sums modulo 2^64.
  for (let i = 0; i < state.length; i++) state[i] += working[i];
}

function compressBlocks(state, schedule, view) {
  for (let offset = 0; offset < view.byteLength; offset += SHA512_BLOCK_BYTES) {
    fillSchedule(schedule, view, offset);
    compress(state, schedule);
  }
}

/** SHA-384 uses the SHA-512 compression function with its own initial state and output size. */
export function sha512FamilyDigest(algorithm, bytes) {
  const isSha384 = algorithm === 'sha384';
  const state = BigUint64Array.from(isSha384 ? SHA384_INITIAL : SHA512_INITIAL);
  const schedule = new BigUint64Array(ROUND_CONSTANTS.length);
  const remaining = bytes.length % SHA512_BLOCK_BYTES;
  const fullLength = bytes.length - remaining;
  compressBlocks(state, schedule, new DataView(bytes.buffer, bytes.byteOffset, fullLength));

  const blocks = remaining < SHA512_BLOCK_BYTES - LENGTH_BYTES ? 1 : 2;
  const tail = new Uint8Array(blocks * SHA512_BLOCK_BYTES);
  tail.set(bytes.subarray(fullLength));
  tail[remaining] = 0x80;
  const padding = new DataView(tail.buffer);
  // The high word of the 128-bit bit length is zero for every JavaScript byte array.
  padding.setBigUint64(tail.length - WORD_BYTES, BigInt(bytes.length) * 8n);
  compressBlocks(state, schedule, padding);

  const outputWords = isSha384 ? 6 : 8;
  const result = new Uint8Array(outputWords * WORD_BYTES);
  const output = new DataView(result.buffer);
  for (let i = 0; i < outputWords; i++) output.setBigUint64(i * WORD_BYTES, state[i]);
  return result;
}
