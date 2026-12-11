import { CODES, NOT_IMPLEMENTED } from '../core/errors.js';
import { builtinError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { hmac } from './hmac.js';
import { decodeSignature, utf8 } from './jwt-hs/signature.js';
import { hmacSha256 } from './jwt-hs/sha256.js';

function signatureMac(algorithm, key, message) {
  try {
    return hmac(algorithm, key, message);
  } catch (error) {
    // The HMAC overlay can run against a tree that still has the L086 digest stub.
    if (algorithm !== 'sha256' || error.code !== CODES.notImplemented ||
        error.message !== `${NOT_IMPLEMENTED}L086-hashes`) throw error;
    return hmacSha256(key, message);
  }
}

function verify(name, algorithm, token, secret) {
  const sections = token.split('.');
  if (sections.length === 1) throw builtinError(name, 'encoded JWT had no period separators');
  if (sections.length !== 3) throw builtinError(name, `encoded JWT must have 3 sections, found ${sections.length}`);

  const [header, payload, encodedSignature] = sections;
  const signature = decodeSignature(name, encodedSignature);
  const mac = signatureMac(algorithm, utf8(secret), utf8(`${header}.${payload}`));
  if (signature.length !== mac.length) return false;

  let differences = 0;
  for (let i = 0; i < mac.length; i++) differences |= signature[i] ^ mac[i];
  return differences === 0;
}

for (const bits of [256, 384, 512]) {
  const name = `io.jwt.verify_hs${bits}`;
  defineBuiltin(name, {
    fn([token, secret]) {
      const encoded = operandOf(name, 1, token, 'string');
      const key = operandOf(name, 2, secret, 'string');
      return verify(name, `sha${bits}`, encoded, key);
    },
  });
}
