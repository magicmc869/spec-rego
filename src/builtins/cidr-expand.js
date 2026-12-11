import { builtinError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { setOf } from '../core/value.js';
import { parseCIDR } from './cidr.js';

const MAPPED_START = 0xffffn << 32n;
const MAPPED_END = MAPPED_START + (1n << 32n);

function formatIPv4(value) {
  const address = Number(value);
  return [address >>> 24, (address >>> 16) & 255, (address >>> 8) & 255, address & 255].join('.');
}

function formatIPv6(value) {
  const groups = [];
  let zeroStart = 0;
  let bestStart = 0;
  let bestLength = 1;

  for (let shift = 112n; shift >= 0n; shift -= 16n) {
    const group = (value >> shift) & 0xffffn;
    groups.push(group.toString(16));
    if (group !== 0n) zeroStart = groups.length;

    const zeroLength = groups.length - zeroStart;
    // Compress the first longest run of at least two zero groups.
    if (zeroLength > bestLength) {
      bestStart = zeroStart;
      bestLength = zeroLength;
    }
  }

  if (bestLength === 1) return groups.join(':');
  const before = groups.slice(0, bestStart).join(':');
  const after = groups.slice(bestStart + bestLength).join(':');
  return `${before}::${after}`;
}

function* addresses({ ip: { bytes }, bits }) {
  const width = bytes.length * 8;
  let first = 0n;
  for (const byte of bytes) first = (first << 8n) | BigInt(byte);

  const mapped = width === 128 && first >= MAPPED_START && first < MAPPED_END;
  let end = first + (1n << BigInt(width - bits));
  // Go's IPNet.Contains treats mapped addresses as IPv4, ending a plain IPv6 range at that boundary.
  if (width === 128 && first < MAPPED_START && end > MAPPED_START) end = MAPPED_START;

  // OPA increments the address at its original width and checks membership again.
  for (let value = first; value >= first && value < end; value = BigInt.asUintN(width, value + 1n)) {
    if (mapped) yield formatIPv4(value - MAPPED_START);
    else yield width === 32 ? formatIPv4(value) : formatIPv6(value);
  }
}

function cidrExpand([value], { name }) {
  const text = operandOf(name, 1, value, 'string');
  const prefix = parseCIDR(text);
  if (prefix === null) throw builtinError(name, `invalid CIDR address: ${text}`);
  return setOf(addresses(prefix));
}

defineBuiltin('net.cidr_expand', { fn: cidrExpand });
