import { quote } from '../../core/text.js';

const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const URL_CHARS = {
  path: /^[A-Za-z\d._~!$&'()*+,/:;=@-]$/,
  fragment: /^[A-Za-z\d._~!$&'()*+,/:;=?@[\]-]$/,
  host: /^[A-Za-z\d._~!$&'()*+,;=:[\]-]$/,
  userinfo: /^[A-Za-z\d._~!$&'()*+,;=:-]$/,
};

function validateIPv6(host) {
  const end = host.indexOf('%');
  const address = end === -1 ? host : host.slice(0, end);
  if (!address.includes(':')) {
    if (IPV4.test(address) && address.split('.').every((part) => Number(part) <= 255)) return;
    throw new Error(`invalid host: ParseAddr(${quote(address)}): unable to parse IP`);
  }
  const halves = address.split('::');
  const fields = halves.flatMap((half) => half ? half.split(':') : []);
  const ip = fields.at(-1);
  const ipv4 = IPV4.test(ip ?? '');
  if (ipv4) fields.pop();
  const groups = fields.length + (ipv4 ? 2 : 0);
  const validLength = halves.length === 1 ? groups === 8 : halves.length === 2 && groups < 8;
  if (!validLength || fields.some((field) => !/^[A-Fa-f0-9]{1,4}$/.test(field))) {
    throw new Error(`invalid host: ParseAddr(${quote(address)}): invalid IPv6 address`);
  }
}

function validateEscapes(component) {
  const bad = /%(?![\da-f]{2})/i.exec(component);
  if (bad) throw new Error(`invalid URL escape ${quote(component.slice(bad.index, bad.index + 3))}`);
}

function escapeComponent(component, allowed) {
  validateEscapes(component);
  return component.replace(/%[\da-f]{2}|./giu, (char) => {
    if (char.length === 3 && char[0] === '%') return char;
    return allowed.test(char) ? char : encodeURIComponent(char).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  });
}

function authorityText(authority) {
  const at = authority.lastIndexOf('@');
  const name = authority.slice(at + 1);
  const bracketed = name.startsWith('[');
  const end = name.lastIndexOf(']');
  if (bracketed && end < 0) throw new Error("missing ']' in host");
  const port = bracketed ? name.slice(end + 1) : /:([^:]*)$/.exec(name)?.[0];
  if (port && !/^:\d*$/.test(port)) throw new Error(`invalid port ${quote(port)} after host`);
  const invalid = /[ "'<>^{|`\\]/.exec(name)?.[0];
  if (invalid) throw new Error(`invalid character ${quote(invalid)} in host name`);
  if (bracketed) validateIPv6(name.slice(1, end));
  const host = escapeComponent(name, URL_CHARS.host);
  return at === -1 ? host : escapeComponent(authority.slice(0, at), URL_CHARS.userinfo) + '@' + host;
}

function hierarchical(text) {
  if (text[0] === ':') throw new Error('missing protocol scheme');
  if (!text.startsWith('//') || text.startsWith('///')) {
    if (/^[^/:]*:/.test(text)) throw new Error('first path segment in URL cannot contain colon');
    return escapeComponent(text, URL_CHARS.path);
  }
  const [, authority, path] = /^\/\/([^/]*)(.*)$/s.exec(text);
  return '//' + authorityText(authority) + escapeComponent(path, URL_CHARS.path);
}

export function normalizeRef(ref) {
  if (ref === '') throw new Error('ref URL may not be empty string');
  try {
    const hash = ref.indexOf('#');
    const main = hash === -1 ? ref : ref.slice(0, hash);
    const fragment = hash === -1 ? '' : escapeComponent(ref.slice(hash + 1), URL_CHARS.fragment);
    if (/[\x00-\x1f\x7f]/.test(main)) throw new Error('net/url: invalid control character in URL');
    const question = main.indexOf('?');
    const head = question === -1 ? main : main.slice(0, question);
    const query = question === -1 ? '' : main.slice(question);
    const scheme = SCHEME.exec(head)?.[0] ?? '';
    const path = head.slice(scheme.length);
    const opaque = scheme !== '' && !path.startsWith('/');
    return scheme.toLowerCase() + (opaque ? path : hierarchical(path)) + query + (fragment ? '#' + fragment : '');
  } catch (error) {
    throw new Error(`parse ${quote(ref)}: ${error.message}`, { cause: error });
  }
}
