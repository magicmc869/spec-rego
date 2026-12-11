import { inline, keySeparator } from './yaml-flow.js';
import { empty, mapping, properties, scalar, sequence, string, stripComment, tagged, yamlError } from './yaml-value.js';

const SEQUENCE_ITEM = /^-(?:[ \t]+|$)/;
const DOCUMENT_END = /^(?:---|\.\.\.)(?:[ \t]*(?:#.*)?$)/;
const BLOCK_SCALAR = /^([|>])(?:([+-])([1-9])?|([1-9])([+-])?)?$/;
const EXPLICIT_KEY = /^\?(?:[ \t]+|$)/;

function readLine(text) {
  const indent = /^ */.exec(text)[0].length;
  const content = text.slice(indent);
  return { text, content, indent, blank: /^[ \t]*(?:#.*)?$/.test(content) };
}

function blockText(lines, folded) {
  if (!folded) return lines.join('\n');
  const lastText = lines.findLastIndex((line) => line !== '');
  let value = '';
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const next = lines[i + 1];
    value += line;
    if (next === undefined) break;
    // Blank lines are paragraph breaks. More-indented lines retain their LF.
    if (/^\s/.test(line) || /^\s/.test(next) || line === '' || i === lastText) value += '\n';
    else if (next !== '') value += ' ';
  }
  return value;
}

class Block {
  constructor(lines) {
    this.lines = lines.map(readLine);
    this.index = 0;
    this.anchors = new Map();
  }

  get current() {
    return this.lines[this.index];
  }

  skipBlank() {
    while (this.current?.blank) this.index += 1;
  }

  literal(header, parent, line) {
    const [, type, firstSign, afterSign, beforeSign, lastSign] = header;
    const chomp = firstSign ?? lastSign;
    const digits = afterSign ?? beforeSign;
    const upcoming = this.lines.slice(this.index).find(({ text }) => text.trim() !== '');
    const indent = digits === undefined ? Math.max(upcoming?.indent ?? 0, parent + 1) : Math.max(parent, 0) + Number(digits);
    const lines = [];
    while (this.current !== undefined) {
      const { text, indent: col } = this.current;
      if (text.trim() !== '' && col < indent) break;
      lines.push(text.slice(indent));
      this.index += 1;
    }
    if (this.current && this.current.indent > parent && !this.current.blank) {
      yamlError('did not find expected key', this.index);
    }
    const body = blockText(lines, type === '>');
    const value = chomp === '+' ? body + (lines.length > 0 ? '\n' : '') :
      body.replace(/\n+$/, '') + (chomp !== '-' && /[^\n]/.test(body) ? '\n' : '');
    return string(value, line);
  }

  inlineValue(text, line) {
    const stream = [text, ...this.lines.slice(this.index).map((item) => item.text)].join('\n');
    const { value, endLine, rest } = inline(stream, line, this.anchors);
    this.index = endLine;
    if (rest && !rest.startsWith('#')) yamlError('did not find expected key', line);
    return value;
  }

  plainValue(text, parent, line) {
    if (/^[@`%]/.test(text)) yamlError('found character that cannot start any token', line);
    if (keySeparator(text) !== -1) yamlError('mapping values are not allowed in this context');
    let value = text;
    let next = this.index;
    while (next < this.lines.length) {
      const item = this.lines[next];
      if (item.blank && item.content.trim() === '') {
        next += 1;
        continue;
      }
      if (item.blank || item.indent <= parent || DOCUMENT_END.test(item.content)) break;
      if (keySeparator(item.content) !== -1) yamlError('mapping values are not allowed in this context', next + 1);
      value += (next === this.index ? ' ' : '\n'.repeat(next - this.index)) + stripComment(item.content);
      this.index = next + 1;
      next += 1;
    }
    return scalar(value, line);
  }

  value(text, parent, line, allowIndentless = false) {
    const props = properties(text.trimStart());
    if (props.anchor !== undefined) this.anchors.set(props.anchor, null);
    const trimmed = stripComment(props.text);
    const header = BLOCK_SCALAR.exec(trimmed);
    let node;
    if (header) node = this.literal(header, parent, line);
    else if (/^[|>]/.test(trimmed)) yamlError('did not find expected comment or line break');
    else if (/^[[{"'*]/.test(props.text)) node = this.inlineValue(props.text, line);
    else if (trimmed === '') {
      this.skipBlank();
      const next = this.current;
      const indentless = allowIndentless && next?.indent === parent && SEQUENCE_ITEM.test(next.content);
      node = next && (next.indent > parent || indentless) ? this.node(next.indent) : empty(line);
    } else node = this.plainValue(trimmed, parent, line);

    node = tagged(node, props.tag);
    if (props.anchor !== undefined) this.anchors.set(props.anchor, node);
    return node;
  }

  key(text, line) {
    const name = text.trim();
    if (name === '') return empty(line);
    if (/^['"[\]{!&*]/.test(name)) {
      const { value, rest } = inline(name, line, this.anchors);
      if (rest) yamlError('did not find expected key', line);
      return value;
    }
    return scalar(name, line);
  }

  explicitPair(indent, line, text) {
    const key = this.value(text, indent, line);
    this.skipBlank();
    if (this.current?.indent !== indent || !/^:(?:[ \t]|$)/.test(this.current.content)) return [key, empty(line)];
    const value = this.current.content.slice(1);
    this.index += 1;
    return [key, this.value(value, indent, this.index, true)];
  }

  map(indent) {
    const line = this.index + 1;
    const entries = [];
    while (this.current?.indent === indent && !DOCUMENT_END.test(this.current.content)) {
      const { content } = this.current;
      const row = this.index + 1;
      if (/^\t/.test(content)) yamlError('found character that cannot start any token', row);
      const explicit = EXPLICIT_KEY.exec(content);
      if (explicit) {
        this.index += 1;
        entries.push(this.explicitPair(indent, row, content.slice(explicit[0].length)));
        this.skipBlank();
        continue;
      }
      const colon = keySeparator(content);
      if (colon === -1) yamlError("could not find expected ':'", row);
      this.index += 1;
      entries.push([this.key(content.slice(0, colon), row), this.value(content.slice(colon + 1), indent, row, true)]);
      this.skipBlank();
    }
    return mapping(entries, line);
  }

  list(indent) {
    const line = this.index + 1;
    const items = [];
    while (this.current?.indent === indent && SEQUENCE_ITEM.test(this.current.content)) {
      const { text, content } = this.current;
      const marker = SEQUENCE_ITEM.exec(content)[0];
      const item = content.slice(marker.length);
      const itemIndent = indent + marker.length;
      const value = properties(item).text;
      if (SEQUENCE_ITEM.test(item) || (!/^[[{]/.test(value) && (EXPLICIT_KEY.test(item) || keySeparator(item) !== -1))) {
        // A compact first pair/item sets the indentation of its continuation.
        this.lines[this.index] = readLine(' '.repeat(itemIndent) + item);
        items.push(this.node(itemIndent));
      } else {
        this.index += 1;
        items.push(this.value(text.slice(itemIndent), indent, this.index));
      }
      this.skipBlank();
    }
    return sequence(items, line);
  }

  node(indent) {
    const { content } = this.current;
    if (/^\t/.test(content)) yamlError('found character that cannot start any token', this.index + 1);
    if (SEQUENCE_ITEM.test(content)) return this.list(indent);
    if (EXPLICIT_KEY.test(content) || (!/^[[{]/.test(content) && keySeparator(content) !== -1)) return this.map(indent);
    this.index += 1;
    return this.value(content, indent - 1, this.index);
  }

  document() {
    this.skipBlank();
    if (/^---(?:[ \t]*(?:#.*)?$)/.test(this.current?.content ?? '')) {
      this.index += 1;
      this.skipBlank();
    }
    if (!this.current || DOCUMENT_END.test(this.current.content)) return empty(this.index + 1);
    const indent = this.current.indent;
    const value = this.node(indent);
    this.skipBlank();
    if (this.current && this.current.indent >= indent && !DOCUMENT_END.test(this.current.content)) {
      yamlError('did not find expected key', this.index);
    }
    return value;
  }
}

export const parseYaml = (lines) => new Block(lines).document();
