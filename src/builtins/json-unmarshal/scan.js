// Scan one JSON value and report errors as Go's streaming decoder does.
// The caller decides how to handle anything left after the first value.
import { quote } from '../../core/text.js';

const SPACE = /[ \t\r\n]*/y;
const DIGITS = /[0-9]+/y;
const STRING_TEXT = /[^"\\\u0000-\u001f]*/y;
const HEX = /^[0-9a-fA-F]*$/;
const RAW_ESCAPE = /^[\p{L}\p{M}\p{N}\p{P}\p{S}]+$/u;
const ESCAPES = new Set(['"', '\\', '/', 'b', 'f', 'n', 'r', 't']);
const WORDS = new Map([['n', 'null'], ['t', 'true'], ['f', 'false']]);

export class JSONScanError extends Error {}

function runeQuote(ch) {
  if (ch === '"') return "'\"'";
  if (ch === "'") return "'\\''";
  return `'${quote(ch).slice(1, -1)}'`;
}

// Go shows the offending escape as bytes, which may end in a partial UTF-8 rune.
function escapeQuote(text, width) {
  let prefix = '';
  let tail = '';
  for (const ch of text) {
    if (width === 0) break;
    const cp = ch.codePointAt(0);
    const size = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    if (size > width) {
      const first = [0, 0, 0xc0, 0xe0, 0xf0][size];
      for (let i = 0; i < width; i++) {
        const bits = cp >> (6 * (size - i - 1));
        const byte = i === 0 ? first | bits : 0x80 | (bits & 0x3f);
        tail += `\\x${byte.toString(16)}`;
      }
      break;
    }
    prefix += ch;
    width -= size;
  }
  if (tail === '' && RAW_ESCAPE.test(prefix) && !/[`\ufffd]/.test(prefix)) {
    return `\`${prefix}\``;
  }
  return `${quote(prefix).slice(0, -1)}${tail}"`;
}

export class JSONScanner {
  constructor(text) {
    this.text = text;
    this.offset = 0;
  }

  get char() {
    return this.text[this.offset];
  }

  match(pattern) {
    pattern.lastIndex = this.offset;
    if (pattern.exec(this.text) === null) return false;
    this.offset = pattern.lastIndex;
    return true;
  }

  space() {
    this.match(SPACE);
  }

  invalid(context) {
    if (this.char === undefined) throw new JSONScanError('unexpected EOF');
    const ch = String.fromCodePoint(this.text.codePointAt(this.offset));
    throw new JSONScanError(`invalid character ${runeQuote(ch)} ${context}`);
  }

  escape() {
    const start = this.offset++;
    const ch = this.char;
    if (ESCAPES.has(ch)) {
      this.offset++;
      return;
    }
    if (ch === 'u') {
      const digits = this.text.slice(this.offset + 1, this.offset + 5);
      if (HEX.test(digits)) {
        this.offset += 1 + digits.length;
        if (digits.length === 4) return;
        this.invalid('in string');
      }
    }
    if (ch === undefined) this.invalid('in string');
    const shown = escapeQuote(this.text.slice(start), ch === 'u' ? 6 : 2);
    throw new JSONScanError(`invalid escape sequence ${shown} in string`);
  }

  string() {
    this.offset++;
    for (;;) {
      this.match(STRING_TEXT);
      if (this.char === '"') {
        this.offset++;
        return;
      }
      if (this.char !== '\\') this.invalid('in string');
      this.escape();
    }
  }

  digits() {
    if (!this.match(DIGITS)) this.invalid('in numeric literal');
  }

  number() {
    if (this.char === '-') this.offset++;
    if (this.char === '0') this.offset++;
    else this.digits();
    if (this.char === '.') {
      this.offset++;
      this.digits();
    }
    if (this.char === 'e' || this.char === 'E') {
      this.offset++;
      if (this.char === '+' || this.char === '-') this.offset++;
      this.digits();
    }
  }

  scalar() {
    const ch = this.char;
    if (ch === '"') return this.string();
    if (ch === '-' || (ch >= '0' && ch <= '9')) return this.number();
    const word = WORDS.get(ch);
    if (word === undefined) this.invalid('looking for beginning of value');
    for (const expected of word) {
      if (this.char !== expected) this.invalid(`in literal ${word} (expecting '${expected}')`);
      this.offset++;
    }
  }

  objectKey() {
    if (this.char !== '"') this.invalid('looking for beginning of object key string');
    this.string();
    this.space();
    if (this.char !== ':') this.invalid('after object key');
    this.offset++;
  }

  openContainer(stack) {
    if (stack.length === 10000) throw new JSONScanError('exceeded max depth');
    const close = this.char === '{' ? '}' : ']';
    this.offset++;
    this.space();
    if (this.char === close) {
      this.offset++;
      return false;
    }
    stack.push(close);
    if (close === '}') this.objectKey();
    return true;
  }

  // Close completed containers until the enclosing container needs another value.
  nextValue(stack) {
    while (stack.length > 0) {
      const close = stack.at(-1);
      this.space();
      if (this.char === ',') {
        this.offset++;
        this.space();
        if (close === '}') this.objectKey();
        return true;
      }
      if (this.char !== close) {
        this.invalid(close === '}' ? 'after object key:value pair' : 'after array element');
      }
      this.offset++;
      stack.pop();
    }
    return false;
  }

  value() {
    const stack = [];
    for (;;) {
      this.space();
      if (this.char === '{' || this.char === '[') {
        if (this.openContainer(stack)) continue;
      } else {
        this.scalar();
      }
      if (!this.nextValue(stack)) return;
    }
  }
}
