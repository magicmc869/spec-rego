import { empty, mapping, scalar, sequence, string, tagged, yamlError } from './yaml-value.js';

const ESCAPES = new Map([
  ['0', '\0'], ['a', '\x07'], ['b', '\b'], ['t', '\t'], ['\t', '\t'], ['n', '\n'],
  ['v', '\v'], ['f', '\f'], ['r', '\r'], ['e', '\x1b'], [' ', ' '], ['"', '"'],
  ['/', '/'], ['\\', '\\'], ['N', '\x85'], ['_', '\xa0'], ['L', '\u2028'], ['P', '\u2029'],
]);
const HEX = new Map([['x', 2], ['u', 4], ['U', 8]]);
const FLOW_END = /^[,[\]{}]$/;
const BLOCK_KEY_END = /^[:](?:[ \t]|$)/;

function isColon(text, pos) {
  return text[pos] === ':' && (/[\s,[\]{}]/.test(text[pos + 1] ?? ' '));
}

class Inline {
  constructor(text, line, anchors) {
    this.text = text;
    this.pos = 0;
    this.line = line;
    this.anchors = anchors;
  }

  get char() {
    return this.text[this.pos];
  }

  take() {
    const char = this.char;
    this.pos += 1;
    if (char === '\n') this.line += 1;
    return char;
  }

  spaces() {
    while (this.char !== undefined) {
      if (/\s/.test(this.char)) this.take();
      else if (this.char === '#') {
        while (this.char !== undefined && this.char !== '\n') this.take();
      } else return;
    }
  }

  escape() {
    const char = this.take();
    if (ESCAPES.has(char)) return ESCAPES.get(char);
    const size = HEX.get(char);
    if (size === undefined) yamlError('found unknown escape character');
    const digits = this.text.slice(this.pos, this.pos + size);
    if (digits.length !== size || !/^[0-9a-f]+$/i.test(digits)) yamlError('did not find expected hexadecimal number');
    this.pos += size;
    const cp = Number.parseInt(digits, 16);
    if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) yamlError('found invalid Unicode character escape code');
    return String.fromCodePoint(cp);
  }

  fold(escaped) {
    this.take();
    let lines = 0;
    while (/[ \t\n]/.test(this.char ?? '')) {
      if (this.take() === '\n') lines += 1;
    }
    return lines === 0 ? (escaped ? '' : ' ') : '\n'.repeat(lines);
  }

  quoted(quote) {
    const line = this.line;
    this.take();
    let value = '';
    while (this.char !== undefined) {
      const char = this.char;
      if (char === '\n') {
        value = value.trimEnd() + this.fold(false);
        continue;
      }
      this.take();
      if (char === quote) {
        if (quote !== "'" || this.char !== "'") return string(value, line);
        value += this.take();
      } else if (quote === '"' && char === '\\') {
        value += this.char === '\n' ? this.fold(true) : this.escape();
      } else value += char;
    }
    yamlError('found unexpected end of stream', this.line + 1);
  }

  plain(flow) {
    const line = this.line;
    const start = this.pos;
    while (this.char !== undefined) {
      const char = this.char;
      if (char === '\n' && !flow) break;
      if (flow && FLOW_END.test(char)) break;
      if (isColon(this.text, this.pos)) break;
      if (char === '#' && (this.pos === start || /\s/.test(this.text[this.pos - 1]))) break;
      this.take();
    }
    const text = this.text.slice(start, this.pos).trimEnd().replace(/[ \t]*\n[ \t]*/g, ' ');
    if (text === '') yamlError('did not find expected node content', line);
    return scalar(text, line);
  }

  property() {
    const start = this.pos;
    this.take();
    if (this.text.startsWith('!<', start)) {
      const end = this.text.indexOf('>', this.pos + 1);
      if (end === -1) yamlError("did not find the expected '>'");
      this.pos = end + 1;
    } else {
      while (this.char !== undefined && !/[\s,[\]{}]/.test(this.char)) this.take();
    }
    return this.text.slice(start, this.pos);
  }

  alias() {
    const name = this.property().slice(1);
    if (!this.anchors.has(name)) yamlError(`unknown anchor '${name}' referenced`);
    const node = this.anchors.get(name);
    if (node === null) yamlError(`anchor '${name}' value contains itself`);
    return node;
  }

  value(flow) {
    this.spaces();
    const props = new Map();
    while (this.char === '&' || this.char === '!') {
      const property = this.property();
      props.set(property[0], property);
      this.spaces();
    }
    const anchor = props.get('&')?.slice(1);
    if (anchor !== undefined) this.anchors.set(anchor, null);
    const char = this.char;
    let node;
    if (char === '[' || char === '{') node = this.collection(char === '{');
    else if (char === '"' || char === "'") node = this.quoted(char);
    else if (char === '*') node = this.alias();
    else if (char === undefined) node = empty(this.line);
    else node = this.plain(flow);

    const tag = props.get('!');
    node = tagged(node, tag?.startsWith('!<') ? tag.slice(2, -1) : tag);
    if (anchor !== undefined) this.anchors.set(anchor, node);
    return node;
  }

  pair(key) {
    if (this.char !== ':') return [key, empty(this.line)];
    this.take();
    this.spaces();
    const value = this.char === ',' || this.char === '}' || this.char === ']' ? empty(this.line) : this.value(true);
    return [key, value];
  }

  collection(isMap) {
    const line = this.line;
    this.take();
    const close = isMap ? '}' : ']';
    const values = [];
    this.spaces();
    while (this.char !== close) {
      if (this.char === undefined || this.char === ',') {
        yamlError('did not find expected node content', this.line);
      }
      const key = isColon(this.text, this.pos) ? empty(this.line) : this.value(true);
      this.spaces();
      if (isMap) values.push(this.pair(key));
      else values.push(this.char === ':' ? mapping([this.pair(key)], key.line) : key);
      this.spaces();
      if (this.char === close) break;
      if (this.char !== ',') {
        yamlError(`did not find expected ',' or '${close}'`, this.char === undefined ? line : undefined);
      }
      this.take();
      this.spaces();
    }
    this.take();
    return isMap ? mapping(values, line) : sequence(values, line);
  }
}

export function inline(text, line, anchors) {
  const state = new Inline(text, line, anchors);
  const value = state.value(false);
  return { value, endLine: state.line, rest: text.slice(state.pos).split('\n', 1)[0].trim() };
}

// Find a block mapping's separator, ignoring colons inside quotes and in
// plain keys such as URLs. Flow keys are handled by the inline parser.
export function keySeparator(text) {
  let quote;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quote !== undefined) {
      if (char === '\\' && quote === '"') i += 1;
      else if (char === quote) quote = undefined;
    } else if (i === 0 && (char === "'" || char === '"')) quote = char;
    else if (char === '#' && (i === 0 || /\s/.test(text[i - 1]))) return -1;
    else if (char === ':' && BLOCK_KEY_END.test(text.slice(i))) return i;
  }
  return -1;
}
