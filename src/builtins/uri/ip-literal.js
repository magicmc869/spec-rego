import { quoteOctets } from './octets.js';

const IPV6_DIGITS = /^[0-9a-fA-F]+/;

function ipv4Error(text, fail) {
  let value = 0;
  let digits = 0;
  let dots = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch >= '0' && ch <= '9') {
      if (digits === 1 && value === 0) return fail('IPv4 field has octet with leading zero');
      digits += 1;
      value = value * 10 + Number(ch);
      if (value > 255) return fail('IPv4 field has value >255');
      continue;
    }
    if (ch !== '.') return fail('unexpected character', text.slice(i));
    if (digits === 0 || i === text.length - 1) {
      return fail('IPv4 field must have at least one digit', text.slice(i));
    }
    if (dots === 3) return fail('IPv4 address too long');
    dots += 1;
    value = 0;
    digits = 0;
  }
  if (dots < 3) return fail('IPv4 address too short');
  return undefined;
}

function ipv6LengthError(groups, compressed, fail) {
  if (groups < 8 && !compressed) return fail('address string too short');
  if (groups === 8 && compressed) return fail('the :: must expand to at least one field of zeros');
  return undefined;
}

function ipv6TailError(rest, groups, compressed, fail) {
  if (!compressed && groups !== 6) {
    return fail('embedded IPv4 address must replace the final 2 fields of the address', rest);
  }
  if (groups > 6) return fail('too many hex fields to fit an embedded IPv4 at the end of the address', rest);
  return ipv4Error(rest, fail) ?? ipv6LengthError(groups + 2, compressed, fail);
}

function ipv6Error(text, fail) {
  const zone = text.indexOf('%');
  if (zone === text.length - 1) return fail('zone must be a non-empty string');
  let rest = zone < 0 ? text : text.slice(0, zone);
  let compressed = rest.startsWith('::');
  if (compressed) rest = rest.slice(2);
  let groups = 0;

  while (rest !== '' && groups < 8) {
    const digits = IPV6_DIGITS.exec(rest)?.[0].length ?? 0;
    if (digits === 0) return fail('each colon-separated field must have at least one digit', rest);
    if (digits > 4) return fail('each group must have 4 or less digits', rest);
    if (rest[digits] === '.') return ipv6TailError(rest, groups, compressed, fail);
    groups += 1;
    rest = rest.slice(digits);
    if (rest === '') break;
    if (rest[0] !== ':') return fail('unexpected character, want colon', rest);
    if (rest.length === 1) return fail('colon must be followed by more characters', rest);
    rest = rest.slice(1);
    if (rest[0] === ':') {
      if (compressed) return fail('multiple :: in address', rest);
      compressed = true;
      rest = rest.slice(1);
    }
  }

  if (rest !== '') return fail('trailing garbage after address', rest);
  return ipv6LengthError(groups, compressed, fail);
}

// The first address delimiter selects the grammar, including the diagnostics
// for malformed addresses. IPv4 can appear only as the tail of an IPv6 literal.
export function checkIPLiteral(address) {
  const fail = (message, at = '') => {
    const detail = at === '' ? '' : ' (at ' + quoteOctets(at) + ')';
    return 'invalid host: ParseAddr(' + quoteOctets(address) + '): ' + message + detail;
  };
  switch (/[.:%]/.exec(address)?.[0]) {
    case '.':
      return ipv4Error(address, fail) ?? 'invalid IP-literal';
    case ':':
      return ipv6Error(address, fail);
    case '%':
      return fail('missing IPv6 address');
    default:
      return fail('unable to parse IP');
  }
}
