// CIDR merge compatibility with Open Policy Agent v1.23.0.
// Range behavior adapted from v1/topdown/cidr.go and internal/cidr/merge/merge.go.
// Copyright The OPA Authors
// Copyright 2017-2020 Authors of Cilium
// Licensed under Apache-2.0. See the Apache License in NOTICE.md.

import { builtinError } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { isSet, setOf } from '../core/value.js';
import { parseCIDR, parseIP } from './cidr.js';

const ADDRESS_BITS = 128;
const MAPPED_PREFIX_BITS = 96;
const MAPPED_FIRST = 0xffffn << 32n;
const MAPPED_LAST = MAPPED_FIRST + (1n << 32n) - 1n;
const IPV6_LAST = (1n << 128n) - 1n;

function isMapped(ip) {
  return ip >= MAPPED_FIRST && ip <= MAPPED_LAST;
}

function addressOf(bytes) {
  const value = bytes.reduce((ip, byte) => (ip << 8n) | BigInt(byte), 0n);
  return bytes.length === 4 ? MAPPED_FIRST | value : value;
}

function blockSize(bits) {
  return 1n << BigInt(ADDRESS_BITS - bits);
}

function readRange(text, name) {
  if (typeof text !== 'string') throw builtinError(name, 'element must be string');

  const cidr = parseCIDR(text);
  let address;
  let bits;
  if (cidr !== null) {
    address = addressOf(cidr.ip.bytes);
    bits = cidr.bits + (cidr.ip.bytes.length === 4 ? MAPPED_PREFIX_BITS : 0);
  } else {
    const ip = parseIP(text);
    if (ip === null) throw builtinError(name, `invalid CIDR address: ${text}`);
    address = addressOf(ip.bytes);
    if (!isMapped(address)) throw builtinError(name, 'IPv6 invalid: needs prefix length');
    // Bare IPv4 addresses use their classful mask and retain host bits if unmerged.
    const firstOctet = (address >> 24n) & 255n;
    bits = MAPPED_PREFIX_BITS + (firstOctet < 128n ? 8 : firstOctet < 192n ? 16 : 24);
  }

  const size = blockSize(bits);
  const first = address & -size;
  return { first, last: first + size - 1n, original: { address, bits } };
}

function formatPrefix(address, bits) {
  if (isMapped(address)) {
    const octets = [24n, 16n, 8n, 0n].map((shift) => (address >> shift) & 255n);
    return `${octets.join('.')}/${Math.max(0, bits - MAPPED_PREFIX_BITS)}`;
  }

  const groups = address.toString(16).padStart(32, '0').match(/.{4}/g)
    .map((group) => Number.parseInt(group, 16).toString(16));
  let longest = 1;
  let start = 0;
  let run = 0;
  for (let index = 0; index < groups.length; index++) {
    run = groups[index] === '0' ? run + 1 : 0;
    if (run > longest) {
      longest = run;
      start = index + 1 - run;
    }
  }
  if (longest === 1) return `${groups.join(':')}/${bits}`;
  return `${groups.slice(0, start).join(':')}::${groups.slice(start + longest).join(':')}/${bits}`;
}

function previous(ip) {
  return ip === 0n || ip === MAPPED_FIRST ? ip : ip - 1n;
}

function next(ip) {
  return ip === IPV6_LAST || ip === MAPPED_LAST ? ip : ip + 1n;
}

// Split a prefix until the excluded address is isolated. OPA compares the
// exclusion's prefix length in its own address family to the target's depth.
function partition(prefix, exclude, limit = isMapped(exclude) && !isMapped(prefix.address) ? 32 : ADDRESS_BITS) {
  const left = [];
  const right = [];
  let { address, bits } = prefix;
  if (exclude < address) return { left, right: [prefix] };
  if (exclude >= address + blockSize(bits)) return { left: [prefix], right };

  while (bits < limit) {
    bits++;
    const midpoint = address + blockSize(bits);
    if (exclude < midpoint) {
      right.push({ address: midpoint, bits });
    } else {
      left.push({ address, bits });
      address = midpoint;
    }
  }
  return { left, right };
}

function* prefixesOf({ first, last, original }) {
  if (original !== null) {
    yield formatPrefix(original.address, original.bits);
    return;
  }

  const differing = first ^ last;
  const bits = differing === 0n ? ADDRESS_BITS : ADDRESS_BITS - differing.toString(2).length;
  let span = { address: last & -blockSize(bits), bits };
  // Go's spanning prefix uses a minimal byte encoding for IPv6. A nonzero
  // four-byte encoding is interpreted as IPv4, outside the original range.
  if (span.address >= (1n << 24n) && span.address < (1n << 32n)) return;

  if (span.address < first) {
    let { right } = partition(span, previous(first));
    // If OPA's mixed-family partition exhausts its depth without a
    // right-hand prefix, continue with the full IPv6 depth.
    if (right.length === 0) ({ right } = partition(span, first - 1n, ADDRESS_BITS));
    [span] = right;
    for (const { address, bits } of right.slice(1)) yield formatPrefix(address, bits);
  }

  const upper = span.address + blockSize(span.bits) - 1n;
  if (upper <= last) {
    yield formatPrefix(span.address, span.bits);
  } else {
    const { left } = partition(span, next(last));
    for (const { address, bits } of left) yield formatPrefix(address, bits);
  }
}

function* mergedPrefixes(ranges) {
  ranges.sort((a, b) => {
    const delta = (a.last - b.last) || (a.first - b.first);
    return delta < 0n ? -1 : Number(delta > 0n);
  });

  let pending = ranges.pop();
  while (ranges.length > 0) {
    const range = ranges.pop();
    if (range.last < previous(pending.first)) {
      yield* prefixesOf(pending);
      pending = range;
    } else {
      const first = range.first < pending.first ? range.first : pending.first;
      pending = { first, last: pending.last, original: null };
    }
  }
  if (pending !== undefined) yield* prefixesOf(pending);
}

function cidrMerge([values], { name }) {
  if (!Array.isArray(values) && !isSet(values)) throw builtinError(name, 'operand must be an array');
  const ranges = Array.from(values, (value) => readRange(value, name));
  return setOf(mergedPrefixes(ranges));
}

defineBuiltin('net.cidr_merge', { fn: cidrMerge });
