// Tokenization adapted from glob-intersection v0.2.0 by Yash Tewari.
// SPDX-License-Identifier: Apache-2.0. See docs/leaves/L078-regex-globs.md.

import { builtinError } from '../../core/operands.js';
import { formatGlobError } from './error-message.js';

const isFlag = (rune) => rune === '+' || rune === '*';

// Keep classes as sorted, disjoint code point intervals. Some Unicode ranges
// span more than a million code points.
function mergeRanges(ranges) {
  ranges.sort(([a], [b]) => a - b);
  const merged = [];
  for (const [start, end] of ranges) {
    const last = merged.at(-1);
    if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

function sameAtom(a, b) {
  if (a.kind !== b.kind || a.ranges.length !== b.ranges.length) return false;
  return a.ranges.every(([start, end], index) => {
    const [otherStart, otherEnd] = b.ranges[index];
    return start === otherStart && end === otherEnd;
  });
}

class GlobParser {
  constructor(pattern, name) {
    this.pattern = pattern;
    this.name = name;
    this.runes = [...pattern];
    this.pos = 0;
  }

  fail(reason, ...args) {
    const message = formatGlobError(`input:${this.pattern}, pos:${this.pos}, ${reason}: %w`, args);
    throw builtinError(this.name, message);
  }

  readRune() {
    const rune = this.runes[this.pos];
    if (rune !== '\\') {
      this.pos++;
      return { rune, escaped: false };
    }
    if (this.pos + 1 === this.runes.length) this.fail('input ends with a \\ (escape) character');
    const literal = this.runes[this.pos + 1];
    this.pos += 2;
    return { rune: literal, escaped: true };
  }

  readRange(start) {
    if (start === null) this.fail("range character '-' must be preceded by a Unicode character");
    if (this.pos >= this.runes.length - 1) this.fail("range character '-' must be followed by a Unicode character");
    const { rune, escaped } = this.readRune();
    if (!escaped && (rune === ']' || rune === '-')) {
      this.fail("range character '-' cannot be followed by a special symbol");
    }
    const end = rune.codePointAt(0);
    if (end < start) this.fail("range is out of order: '%s' comes before '%s' in Unicode", rune, String.fromCodePoint(start));
    return [start, end];
  }

  readClass() {
    const ranges = [];
    let previous = null;
    while (this.pos < this.runes.length) {
      const { rune, escaped } = this.readRune();
      if (!escaped && rune === ']') return mergeRanges(ranges);
      if (!escaped && rune === '-') {
        ranges.push(this.readRange(previous));
        previous = null;
      } else {
        previous = rune.codePointAt(0);
        ranges.push([previous, previous]);
      }
    }
    this.fail('found [ without matching ]');
  }

  readAtom() {
    const { rune, escaped } = this.readRune();
    if (!escaped) {
      if (rune === '.') return { kind: 'dot', ranges: [] };
      if (rune === '[') return { kind: 'class', ranges: this.readClass() };
      if (rune === ']') this.fail("set-close ']' with no preceding '['");
      if (isFlag(rune)) this.fail("flag '%s' must be preceded by a non-flag", rune);
    }
    const point = rune.codePointAt(0);
    return { kind: 'literal', ranges: [[point, point]] };
  }
}

export function parseGlob(pattern, name) {
  const parser = new GlobParser(pattern, name);
  const tokens = [];
  while (parser.pos < parser.runes.length) {
    const atom = parser.readAtom();
    const flag = parser.runes[parser.pos];
    if (isFlag(flag)) {
      parser.pos++;
      atom.flag = flag;
    }
    const previous = tokens.at(-1);
    if (atom.flag && previous?.flag && sameAtom(atom, previous)) {
      if (atom.flag === '+') previous.flag = '+';
    } else {
      tokens.push(atom);
    }
  }
  return tokens;
}
