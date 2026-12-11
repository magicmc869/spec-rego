import { builtinError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { quote } from '../core/text.js';
import { objectOf } from '../core/value.js';
import { checkIPLiteral } from './uri/ip-literal.js';
import { decodeOctets, encodeOctets, escapeByte, quoteOctets } from './uri/octets.js';

const USERINFO_CHAR = /^[A-Za-z0-9._~!$&'()*+,;=:@%-]*$/;
const HOST_CHAR = /^[A-Za-z0-9._~!$&'()*+,;=:[\]<>"-]$/;
const PORT = /^:[0-9]*$/;
const ESCAPE = /^[0-9a-fA-F]{2}$/;
const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;

class URIError extends Error {}

function cut(text, delimiter) {
  const i = text.indexOf(delimiter);
  return i < 0 ? [text, ''] : [text.slice(0, i), text.slice(i + 1)];
}

// Go unescapes bytes even when the resulting string contains invalid UTF-8.
function unescape(text, mode) {
  const octets = encodeOctets(text);
  return octets.replace(mode === undefined ? /%[\s\S]{0,2}/g : /%[\s\S]{0,2}|[^\x80-\xff]/g, (part) => {
    if (part[0] !== '%') {
      if (!HOST_CHAR.test(part)) throw new URIError('invalid character ' + quote(part) + ' in host name');
      return part;
    }
    const digits = part.slice(1);
    const byte = Number.parseInt(digits, 16);
    const ch = String.fromCharCode(byte);
    const invalidHostEscape = mode === 'host' && byte < 128 && ch !== '%';
    const invalidZoneEscape = mode === 'zone' && ch !== '%' && ch !== ' ' && !HOST_CHAR.test(ch);
    if (!ESCAPE.test(digits) || invalidHostEscape || invalidZoneEscape) {
      throw new URIError('invalid URL escape ' + quoteOctets(part));
    }
    return ch;
  });
}

function checkPort(port) {
  if (port !== '' && !PORT.test(port)) throw new URIError('invalid port ' + quote(port) + ' after host');
}

function parseHost(host, scheme) {
  const bracket = host.lastIndexOf('[');
  if (bracket > 0) throw new URIError('invalid IP-literal');
  if (bracket === 0) {
    const close = host.lastIndexOf(']');
    if (close < 0) throw new URIError("missing ']' in host");
    const port = host.slice(close + 1);
    checkPort(port);
    const literal = host.slice(1, close);
    const zone = literal.indexOf('%25');
    const address = zone < 0
      ? unescape(literal, 'host')
      : unescape(literal.slice(0, zone), 'host') + unescape(literal.slice(zone), 'zone');
    const error = checkIPLiteral(address);
    if (error !== undefined) throw new URIError(error);
    return '[' + address + ']' + port;
  }

  // Only HTTP(S) requires a single colon in an unbracketed authority.
  const colon = scheme === 'http' || scheme === 'https' ? host.indexOf(':') : host.lastIndexOf(':');
  if (colon >= 0) checkPort(host.slice(colon));
  return unescape(host, 'host');
}

function authorityFields(authority, scheme) {
  const at = authority.lastIndexOf('@');
  const host = parseHost(authority.slice(at + 1), scheme);
  if (at >= 0) {
    const userinfo = authority.slice(0, at);
    if (!USERINFO_CHAR.test(userinfo)) throw new URIError('net/url: invalid userinfo');
    const [username, password] = cut(userinfo, ':');
    unescape(username);
    unescape(password);
  }

  const colon = host.lastIndexOf(':');
  const hasPort = colon >= 0 && PORT.test(host.slice(colon));
  const hostname = hasPort ? host.slice(0, colon) : host;
  return {
    hostname: decodeOctets(hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname),
    port: hasPort ? host.slice(colon + 1) : '',
  };
}

function pathFields(rawPath) {
  const octets = unescape(rawPath);
  const path = decodeOctets(octets);
  const escaped = octets.replace(/[^A-Za-z0-9._~$&+,/:;=@-]/g, escapeByte);
  return { path, raw_path: rawPath === escaped ? path : rawPath };
}

function parseBeforeFragment(uri) {
  for (const ch of uri) {
    const code = ch.charCodeAt(0);
    if (code < 32 || code === 127) throw new URIError('net/url: invalid control character in URL');
  }
  if (uri.startsWith(':')) throw new URIError('missing protocol scheme');
  const prefix = SCHEME.exec(uri)?.[0] ?? '';
  const scheme = prefix.slice(0, -1).toLowerCase();
  const [rest, rawQuery] = cut(uri.slice(prefix.length), '?');
  const fields = { scheme, raw_query: rawQuery };

  if (!rest.startsWith('/')) {
    if (scheme !== '') return fields; // An opaque URI.
    if (cut(rest, '/')[0].includes(':')) throw new URIError('first path segment in URL cannot contain colon');
  }
  if (rest.startsWith('//') && (scheme !== '' || !rest.startsWith('///'))) {
    const slash = rest.indexOf('/', 2);
    const authority = slash < 0 ? rest.slice(2) : rest.slice(2, slash);
    return { ...fields, ...authorityFields(authority, scheme), ...pathFields(slash < 0 ? '' : rest.slice(slash)) };
  }
  return { ...fields, ...pathFields(rest) };
}

function withURLError(uri, parse) {
  try {
    return parse();
  } catch (err) {
    if (!(err instanceof URIError)) throw err;
    throw new URIError('parse ' + quote(uri) + ': ' + err.message);
  }
}

function parseURI(uri) {
  const [beforeFragment, fragment] = cut(uri, '#');
  const fields = withURLError(beforeFragment, () => parseBeforeFragment(beforeFragment));
  fields.fragment = withURLError(uri, () => decodeOctets(unescape(fragment)));
  return fields;
}

defineBuiltin('uri.parse', {
  fn([value], { name }) {
    const uri = operandOf(name, 1, value, 'string');
    try {
      return objectOf(Object.entries(parseURI(uri)).filter(([, field]) => field !== ''));
    } catch (err) {
      if (!(err instanceof URIError)) throw err;
      throw builtinError(name, err.message);
    }
  },
});

defineBuiltin('uri.is_valid', {
  fn([value]) {
    if (typeof value !== 'string' || value === '') return false;
    try {
      parseURI(value);
      return true;
    } catch (err) {
      if (!(err instanceof URIError)) throw err;
      return false;
    }
  },
});
