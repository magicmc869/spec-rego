import { CODES, regoError } from '../../core/errors.js';
import { foldRanges, MAX_RUNE } from './charset.js';
import { bracketClass, classEscape, escapedRune } from './escapes.js';

const FLAGS = new Map([['i', 1], ['m', 2], ['s', 4], ['U', 8]]);
const [IGNORE_CASE, MULTILINE, DOT_ALL, UNGREEDY] = FLAGS.values();
const COUNTED = /\{(0|[1-9][0-9]*)(?:(,)(0|[1-9][0-9]*)?)?\}/y;
const CAPTURE_NAME = /^[0-9A-Za-z_]+$/;
const DOLLAR = ['endText', 'endLine'];
const CARET = ['beginText', 'beginLine'];
const ESCAPED_ASSERTIONS = new Map([['A', 'beginText'], ['z', 'endText'], ['b', 'word'], ['B', 'nonWord']]);
const REPEATS = new Map([['*', [0, Infinity]], ['+', [1, Infinity]], ['?', [0, 1]]]);
const EMPTY = { kind: 'empty', nullable: true, height: 1, size: 1, repeatProduct: 1 };
const MAX_HEIGHT = 1000;
const MAX_SIZE = Math.floor((128 * 2 ** 20) / 40);
const MAX_CLASS_RUNES = (128 * 2 ** 20) / 4;

function atom(kind, props) {
  return { kind, nullable: kind === 'assert', height: 1, size: 1, repeatProduct: 1, ...props };
}

function sequence(kind, children) {
  if (children.length < 2) return children[0] ?? EMPTY;
  let size = kind === 'alt' ? children.length - 1 : 0;
  let height = 0;
  let repeatProduct = 1;
  for (const child of children) {
    size += child.size;
    height = Math.max(height, child.height);
    repeatProduct = Math.max(repeatProduct, child.repeatProduct);
  }
  const nullable = kind === 'alt' ? children.some((child) => child.nullable) : children.every((child) => child.nullable);
  return { kind, children, size, height: height + 1, repeatProduct, nullable };
}

function capture(child, group) {
  return { kind: 'capture', child, group, height: child.height + 1, size: child.size + 2,
    nullable: child.nullable, repeatProduct: child.repeatProduct };
}

function repetition(child, min, max, lazy, counted) {
  const count = max === Infinity ? min : max;
  const repeatProduct = counted ? Math.max(1, count * child.repeatProduct) : child.repeatProduct;
  const size = max === Infinity ? Math.max(1, min) * child.size + (min === 0 ? 2 : 1) :
    Math.max(1, count * child.size + max - min);
  return { kind: 'repeat', child, min, max, lazy, repeatProduct, size, height: child.height + 1,
    nullable: min === 0 || child.nullable };
}

function frame(flags, group) {
  return { flags, group, branches: [], terms: [] };
}

class Parser {
  constructor(source) {
    this.source = source.toWellFormed();
    this.pos = 0;
    this.flags = 0;
    this.groups = [null];
    this.frames = [frame(0, 0)];
    this.lastRepeat = -1;
    this.classRunes = 0;
  }

  peek() {
    return this.source[this.pos] ?? '';
  }

  take() {
    const rune = this.source.codePointAt(this.pos);
    if (rune === undefined) return '';
    const ch = String.fromCodePoint(rune);
    this.pos += ch.length;
    return ch;
  }

  fail(code, start = 0, end = this.pos) {
    const fragment = this.source.slice(start, end);
    throw regoError(CODES.evalBuiltin, 'error parsing regexp: ' + code + ': `' + fragment + '`');
  }

  check(node) {
    if (node.size > MAX_SIZE || this.classRunes > MAX_CLASS_RUNES) {
      this.fail('expression too large', 0, this.source.length);
    }
    if (node.height > MAX_HEIGHT) this.fail('expression nests too deeply', 0, this.source.length);
    return node;
  }

  push(node) {
    this.frames.at(-1).terms.push(this.check(node));
  }

  addClass(ranges) {
    this.classRunes += ranges.length;
    this.push(atom('rune', { ranges }));
  }

  addLiteral(ch) {
    const rune = ch.codePointAt(0);
    const ranges = [rune, rune];
    this.addClass(this.flags & IGNORE_CASE ? foldRanges(ranges) : ranges);
  }

  addAnchor(names) {
    this.push(atom('assert', { test: names[Number(Boolean(this.flags & MULTILINE))] }));
  }

  branch() {
    const current = this.frames.at(-1);
    current.branches.push(this.check(sequence('concat', current.terms)));
    current.terms = [];
  }

  finishFrame() {
    this.branch();
    const { branches, group, flags } = this.frames.pop();
    const node = this.check(sequence('alt', branches));
    this.flags = flags;
    return group > 0 ? capture(node, group) : node;
  }

  openCapture(name) {
    const group = this.groups.length;
    this.groups.push(name);
    this.frames.push(frame(this.flags, group));
  }

  namedCapture(start, nameStart) {
    const end = this.source.indexOf('>', nameStart);
    if (end < 0) this.fail('invalid named capture', start, this.source.length);
    this.pos = end + 1;
    const name = this.source.slice(nameStart, end);
    if (!CAPTURE_NAME.test(name)) this.fail('invalid named capture', start);
    this.openCapture(name);
  }

  inlineFlags(start) {
    let flags = this.flags;
    let clearing = false;
    let sawFlag = false;
    for (let ch = this.take(); ch; ch = this.take()) {
      if (FLAGS.has(ch)) {
        const flag = FLAGS.get(ch);
        flags = clearing ? flags & ~flag : flags | flag;
        sawFlag = true;
      } else if (ch === '-' && !clearing) {
        clearing = true;
        sawFlag = false;
      } else if ((ch === ':' || ch === ')') && (!clearing || sawFlag)) {
        if (ch === ':') this.frames.push(frame(this.flags, 0));
        this.flags = flags;
        return;
      } else {
        break;
      }
    }
    this.fail('invalid or unsupported Perl syntax', start);
  }

  group(start) {
    if (this.peek() !== '?') {
      this.openCapture(null);
      return;
    }
    this.take();
    if (this.source.startsWith('P<', this.pos) && this.pos + 2 < this.source.length) {
      this.namedCapture(start, this.pos + 2);
    } else if (this.peek() === '<' && this.pos + 1 < this.source.length) {
      this.namedCapture(start, this.pos + 1);
    } else {
      this.inlineFlags(start);
    }
  }

  escape(start) {
    const ch = this.peek();
    if (ESCAPED_ASSERTIONS.has(ch)) {
      this.take();
      this.push(atom('assert', { test: ESCAPED_ASSERTIONS.get(ch) }));
    } else if (ch === 'Q') {
      this.take();
      const close = this.source.indexOf('\\E', this.pos);
      const end = close === -1 ? this.source.length : close;
      while (this.pos < end) this.addLiteral(this.take());
      if (close !== -1) this.pos += 2;
    } else {
      this.pos = start;
      const ranges = classEscape(this, Boolean(this.flags & IGNORE_CASE));
      if (ranges === undefined) this.addLiteral(String.fromCodePoint(escapedRune(this)));
      else this.addClass(ranges);
    }
  }

  repeat(start, min, max, counted) {
    const lazySuffix = this.peek() === '?';
    if (lazySuffix) this.take();
    if (this.lastRepeat !== -1) this.fail('invalid nested repetition operator', this.lastRepeat);
    const terms = this.frames.at(-1).terms;
    if (terms.length === 0) this.fail('missing argument to repetition operator', start);
    const lazy = lazySuffix !== Boolean(this.flags & UNGREEDY);
    const node = this.check(repetition(terms.pop(), min, max, lazy, counted));
    if (node.repeatProduct > 1000) this.fail('invalid repeat count', start);
    terms.push(node);
    return start;
  }

  countedRepeat(start) {
    COUNTED.lastIndex = start;
    const match = COUNTED.exec(this.source);
    if (!match) {
      this.addLiteral('{');
      return -1;
    }
    this.pos = COUNTED.lastIndex;
    const min = Number(match[1]);
    const max = match[2] ? Number(match[3] ?? Infinity) : min;
    if (min > 1000 || (match[3] !== undefined && max > 1000) || min > max) this.fail('invalid repeat count', start);
    return this.repeat(start, min, max, true);
  }

  token() {
    const start = this.pos;
    const ch = this.take();
    switch (ch) {
      case '(':
        this.group(start);
        break;
      case ')':
        if (this.frames.length === 1) this.fail('unexpected )', 0, this.source.length);
        this.push(this.finishFrame());
        break;
      case '|':
        this.branch();
        break;
      case '^':
        this.addAnchor(CARET);
        break;
      case '$':
        this.addAnchor(DOLLAR);
        break;
      case '.':
        this.addClass(this.flags & DOT_ALL ? [0, MAX_RUNE] : [0, 9, 11, MAX_RUNE]);
        break;
      case '[':
        this.pos = start;
        this.addClass(bracketClass(this, Boolean(this.flags & IGNORE_CASE)));
        break;
      case '\\':
        this.escape(start);
        break;
      case '{':
        return this.countedRepeat(start);
      case '*':
      case '+':
      case '?':
        return this.repeat(start, ...REPEATS.get(ch), false);
      default:
        this.addLiteral(ch);
    }
    return -1;
  }

  parse() {
    while (this.pos < this.source.length) this.lastRepeat = this.token();
    if (this.frames.length !== 1) this.fail('missing closing )');
    return { root: this.finishFrame(), names: this.groups };
  }
}

export function parseRegex(pattern) {
  return new Parser(pattern).parse();
}
