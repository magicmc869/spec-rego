import { RegoError } from '../core/errors.js';
import { builtinError, operandOf } from '../core/operands.js';
import { builtinOf, defineBuiltin } from '../core/registry.js';
import { arrayOf, isObject } from '../core/value.js';
import { base64UrlDecode } from './base64-hex.js';
import { unmarshal } from './json-unmarshal.js';

const NAME = 'io.jwt.decode';
const BASE64_DECODE = 'base64url.decode';
const JSON_UNMARSHAL = 'json.unmarshal';

function fail(message) {
  throw builtinError(NAME, message);
}

function decodeText(text, section) {
  try {
    return builtinOf(BASE64_DECODE).fn([text]);
  } catch (error) {
    if (!(error instanceof RegoError)) throw error;
    fail(`JWT ${section} had invalid encoding: ${error.message.slice(BASE64_DECODE.length + 2)}`);
  }
}

function decodeObject(text, prefix = '') {
  let value;
  try {
    value = unmarshal(JSON_UNMARSHAL, text);
  } catch (error) {
    if (!(error instanceof RegoError)) throw error;
    fail(`${prefix}invalid JSON: ${error.message.slice(JSON_UNMARSHAL.length + 2)}`);
  }
  if (!isObject(value)) fail(`${prefix}decoded JSON type was not an Object`);
  return value;
}

function decodeSignature(text) {
  const bytes = base64UrlDecode(text);
  // The text decoder supplies the Base64URL diagnostic when the byte helper returns null.
  if (bytes === null) decodeText(text, 'signature');
  let hex = '';
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

function decode(token) {
  for (;;) {
    const sections = token.split('.');
    if (sections.length === 1) fail('encoded JWT had no period separators');
    if (sections.length !== 3) fail(`encoded JWT must have 3 sections, found ${sections.length}`);
    const [encodedHeader, encodedPayload, encodedSignature] = sections;

    const header = decodeObject(decodeText(encodedHeader, 'header'), 'bad JWT header: ');
    if (header.has('enc')) fail('JWT is a JWE object, which is not supported');
    const payload = decodeText(encodedPayload, 'payload');
    const contentType = header.get('cty');
    if (contentType === 'JWT') {
      // OPA strips quotes from the raw payload before decoding the inner token.
      token = payload.replace(/^"+|"+$/g, '');
      continue;
    }
    if (contentType !== undefined && typeof contentType !== 'string') {
      fail('bad JWT header: cty must be a string');
    }
    return arrayOf([header, decodeObject(payload), decodeSignature(encodedSignature)]);
  }
}

defineBuiltin(NAME, { fn: ([token]) => decode(operandOf(NAME, 1, token, 'string')) });
