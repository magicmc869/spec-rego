import { builtinError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';

const MAPPED_PREFIX = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 255];

function parseIPv4(text) {
  const fields = text.split('.');
  if (fields.length !== 4 || !fields.every((field) => /^(0|[1-9][0-9]{0,2})$/.test(field))) return null;
  const bytes = fields.map(Number);
  return bytes.every((byte) => byte <= 255) ? bytes : null;
}

function parseIPv6(text) {
  // A trailing dotted IPv4 address occupies two IPv6 groups.
  if (text.includes('.')) {
    const start = text.lastIndexOf(':') + 1;
    const bytes = parseIPv4(text.slice(start));
    if (bytes === null) return null;
    const high = (bytes[0] * 256 + bytes[1]).toString(16);
    const low = (bytes[2] * 256 + bytes[3]).toString(16);
    text = text.slice(0, start) + high + ':' + low;
  }

  const sections = text.split('::');
  if (sections.length > 2) return null;
  const [head, tail] = sections.map((section) => section === '' ? [] : section.split(':'));
  const right = tail ?? [];
  const missing = 8 - head.length - right.length;
  if (tail === undefined ? missing !== 0 : missing <= 0) return null;

  const fields = [...head, ...Array(missing).fill('0'), ...right];
  if (!fields.every((field) => /^[0-9a-fA-F]{1,4}$/.test(field))) return null;
  return fields.flatMap((field) => {
    const group = Number.parseInt(field, 16);
    return [group >> 8, group & 255];
  });
}

/** Parses an address into four IPv4 bytes or sixteen IPv6 bytes, or returns null. */
export function parseIP(text) {
  if (typeof text !== 'string') return null;
  const bytes = text.includes(':') ? parseIPv6(text) : parseIPv4(text);
  return bytes === null ? null : { bytes };
}

function maskByte(byte, bits) {
  if (bits <= 0) return 0;
  if (bits >= 8) return byte;
  return byte & (255 << (8 - bits));
}

/** Parses a CIDR into a masked network address and its prefix length, or returns null. */
export function parseCIDR(text) {
  if (typeof text !== 'string') return null;
  const slash = text.indexOf('/');
  if (slash === -1) return null;
  const length = text.slice(slash + 1);
  if (!/^[0-9]+$/.test(length)) return null;

  const ip = parseIP(text.slice(0, slash));
  const bits = Number(length);
  if (ip === null || bits > ip.bytes.length * 8) return null;
  return { ip: { bytes: ip.bytes.map((byte, index) => maskByte(byte, bits - index * 8)) }, bits };
}

function normalizePrefix(prefix) {
  const { ip: { bytes }, bits } = prefix;
  // Go treats a mapped network address as IPv4 after masking its host bits.
  if (bytes.length === 16 && MAPPED_PREFIX.every((byte, index) => bytes[index] === byte)) {
    return { ip: { bytes: bytes.slice(12) }, bits: bits - 96 };
  }
  return prefix;
}

function samePrefix(left, right, bits) {
  const leftBytes = left.ip.bytes;
  const rightBytes = right.ip.bytes;
  return leftBytes.length === rightBytes.length && leftBytes.every((byte, index) =>
    maskByte(byte ^ rightBytes[index], bits - index * 8) === 0);
}

function requireAddress(name, value) {
  // OPA reports either runtime operand's type error against operand 1.
  return operandOf(name, 1, value, 'string');
}

function requireCIDR(name, value) {
  const address = requireAddress(name, value);
  const prefix = parseCIDR(address);
  if (prefix === null) throw builtinError(name, `invalid CIDR address: ${address}`);
  return normalizePrefix(prefix);
}

function cidrContains([first, second], { name }) {
  const left = requireCIDR(name, first);
  const address = requireAddress(name, second);
  let prefix = parseCIDR(address);
  if (prefix === null) {
    const ip = parseIP(address);
    if (ip === null) throw builtinError(name, `not a valid textual representation of an IP address or CIDR: ${address}`);
    prefix = { ip, bits: ip.bytes.length * 8 };
  }
  const right = normalizePrefix(prefix);
  return left.bits <= right.bits && samePrefix(left, right, left.bits);
}

function cidrIntersects([first, second], { name }) {
  const left = requireCIDR(name, first);
  const right = requireCIDR(name, second);
  return samePrefix(left, right, Math.min(left.bits, right.bits));
}

defineBuiltin('net.cidr_is_valid', { fn: ([text]) => parseCIDR(text) !== null });
defineBuiltin('net.cidr_contains', { fn: cidrContains });
defineBuiltin('net.cidr_intersects', { fn: cidrIntersects });
