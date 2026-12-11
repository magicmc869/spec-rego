import { categoryAliases, foldOrbits, unicodeRanges } from './unicode-data.js';

export const MAX_RUNE = 0x10ffff;
const ASCII = [0, 127];
const ANY = [0, MAX_RUNE];
const DIGIT = [48, 57];
const UPPER = [65, 90];
const LOWER = [97, 122];
const ALPHA = [...UPPER, ...LOWER];
const ALNUM = [...DIGIT, ...ALPHA];
const WORD = [...DIGIT, ...UPPER, 95, 95, ...LOWER];
const SPACE = [9, 13, 32, 32];

export const perlClasses = new Map([
  ['d', DIGIT],
  ['s', [9, 10, 12, 13, 32, 32]],
  ['w', WORD],
]);

export const posixClasses = new Map([
  ['alnum', ALNUM],
  ['alpha', ALPHA],
  ['ascii', ASCII],
  ['blank', [9, 9, 32, 32]],
  ['cntrl', [0, 31, 127, 127]],
  ['digit', DIGIT],
  ['graph', [33, 126]],
  ['lower', LOWER],
  ['print', [32, 126]],
  ['punct', [33, 47, 58, 64, 91, 96, 123, 126]],
  ['space', SPACE],
  ['upper', UPPER],
  ['word', WORD],
  ['xdigit', [...DIGIT, 65, 70, 97, 102]],
]);

export function isWord(rune) {
  return (rune >= 48 && rune <= 57) || (rune >= 65 && rune <= 90) ||
    (rune >= 97 && rune <= 122) || rune === 95;
}

const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_';
const digits = new Map(Array.from(alphabet, (ch, i) => [ch, i]));

function* integers(data) {
  let value = 0;
  let base = 1;
  for (const ch of data) {
    const digit = digits.get(ch);
    value += (digit % 32) * base;
    if (digit < 32) {
      yield value;
      value = 0;
      base = 1;
    } else {
      base *= 32;
    }
  }
}

const folds = new Map();
let firstRune = 0;
const orbitData = integers(foldOrbits);
for (const count of orbitData) {
  firstRune += orbitData.next().value;
  const orbit = [firstRune];
  while (orbit.length < count) orbit.push(orbit.at(-1) + orbitData.next().value);
  for (const rune of orbit) folds.set(rune, orbit);
}
const foldingRunes = [...folds.keys()].sort((a, b) => a - b);

const groups = new Map([['any', ANY], ['ascii', ASCII]]);
const foldedGroups = new Map();

function decodeRanges(data) {
  const ranges = [];
  let prior = -1;
  const stream = integers(data);
  // The stream alternates gaps after the preceding range and inclusive widths minus one.
  for (const gap of stream) {
    const lo = prior + 1 + gap;
    prior = lo + stream.next().value;
    ranges.push(lo, prior);
  }
  return ranges;
}

export function unicodeClass(name, ignoreCase) {
  if (/[^ A-Za-z0-9_-]/.test(name)) return undefined;
  const key = name.replace(/[ _-]/g, '').toLowerCase();
  const id = categoryAliases.get(key) ?? key;
  if (id === 'assigned') return complement(unicodeClass('Cn', ignoreCase));
  if (!groups.has(id)) {
    const data = unicodeRanges.get(id);
    if (data === undefined) return undefined;
    groups.set(id, decodeRanges(data));
  }
  const ranges = groups.get(id);
  if (!ignoreCase) return ranges;
  if (!foldedGroups.has(id)) foldedGroups.set(id, foldRanges(ranges));
  return foldedGroups.get(id);
}

export function contains(ranges, rune) {
  let low = 0;
  let high = ranges.length / 2;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (rune < ranges[mid * 2]) high = mid;
    else if (rune > ranges[mid * 2 + 1]) low = mid + 1;
    else return true;
  }
  return false;
}

export function union(sets) {
  if (sets.length === 1) return sets[0];
  const spans = [];
  for (const ranges of sets) {
    for (let i = 0; i < ranges.length; i += 2) spans.push([ranges[i], ranges[i + 1]]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  const ranges = [];
  for (const [lo, hi] of spans) {
    const end = ranges.length - 1;
    if (lo <= ranges[end] + 1) ranges[end] = Math.max(ranges[end], hi);
    else ranges.push(lo, hi);
  }
  return ranges;
}

export function complement(ranges) {
  const result = [];
  let lo = 0;
  for (let i = 0; i < ranges.length; i += 2) {
    if (lo < ranges[i]) result.push(lo, ranges[i] - 1);
    lo = ranges[i + 1] + 1;
  }
  if (lo <= MAX_RUNE) result.push(lo, MAX_RUNE);
  return result;
}

export function foldRanges(ranges) {
  if (ranges.length === 0) return ranges;
  if (ranges.length === 2 && ranges[0] === ranges[1]) {
    const orbit = folds.get(ranges[0]);
    return orbit ? union(orbit.map((rune) => [rune, rune])) : ranges;
  }
  const extras = new Set();
  for (const rune of foldingRunes) {
    if (rune < ranges[0]) continue;
    if (rune > ranges.at(-1)) break;
    if (!contains(ranges, rune)) continue;
    for (const equivalent of folds.get(rune)) {
      if (!contains(ranges, equivalent)) extras.add(equivalent);
    }
  }
  return extras.size === 0 ? ranges : union([ranges, ...Array.from(extras, (rune) => [rune, rune])]);
}
