// Nodes retain YAML's scalar spelling and line for typed decoding and diagnostics.
const NULL = /^(?:null|Null|NULL|~)?$/;
const BOOL = /^(?:true|True|TRUE|false|False|FALSE)$/;
const DECIMAL = /^(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:e[+-]?[0-9]+)?$/i;
const INTEGER = /^(?:[0-9]+|0b[01]+|0o[0-7]+|0x[\da-f]+)$/i;
const TIMESTAMP = /^(\d{4})-(\d\d?)-(\d\d?)(?:([Tt ])(\d\d?):(\d\d):(\d\d)(\.\d+)?(Z|[+-]\d\d:\d\d)?)?$/;

export function yamlError(message, line) {
  throw new Error(line === undefined ? `yaml: ${message}` : `yaml: line ${line}: ${message}`);
}

export const sequence = (items, line) => ({ tag: 'seq', items, line });
export const mapping = (entries, line) => ({ tag: 'map', entries, line });
export const string = (raw, line) => ({ tag: 'str', raw, value: raw, line });
export const empty = (line) => ({ tag: 'null', raw: '', value: null, line });

function integer(text) {
  const digits = text.replace(/^[+-]/, '');
  const base = /^0[0-7]+$/.test(digits) ? '0o' + digits.slice(1) : digits;
  const value = BigInt(base) * (text.startsWith('-') ? -1n : 1n);
  return value >= -(2n ** 63n) && value < 2n ** 64n ? value : undefined;
}

function number(raw, line) {
  const normalized = raw.replaceAll('_', '');
  const digits = normalized.replace(/^[+-]/, '');
  if (INTEGER.test(digits)) {
    const value = integer(normalized);
    if (value !== undefined) return { tag: 'int', raw, value, line };
  }
  if (DECIMAL.test(digits)) {
    const value = Number(normalized);
    if (Number.isFinite(value)) return { tag: 'float', raw, value, line };
  }
  if (/^[+-]?\.inf$/i.test(digits)) {
    return { tag: 'float', raw, value: normalized.startsWith('-') ? -Infinity : Infinity, line };
  }
  if (/^\.nan$/i.test(normalized)) return { tag: 'float', raw, value: NaN, line };
  return string(raw, line);
}

function validDate(year, month, day) {
  const m = Number(month);
  const d = Number(day);
  const y = Number(year);
  const days = [31, y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return m >= 1 && d >= 1 && d <= days[m - 1];
}

function timestamp(raw) {
  const parsed = TIMESTAMP.exec(raw);
  if (!parsed) return undefined;
  const [, year, month, day, sep, hour = '0', minute = '00', second = '00', fraction = '', zone = 'Z'] = parsed;
  if (!validDate(year, month, day) || Number(hour) >= 24 || Number(minute) >= 60 || Number(second) >= 60) return undefined;
  if (sep && sep !== ' ' && parsed[9] === undefined) return undefined;
  if (sep === ' ' && parsed[9] !== undefined) return undefined;
  const nanos = fraction.slice(0, 10).replace(/0+$/, '').replace(/^\.$/, '');
  return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}T${hour.padStart(2, '0')}:${minute}:${second}${nanos}${zone === '+00:00' || zone === '-00:00' ? 'Z' : zone}`;
}

export function scalar(raw, line) {
  if (raw === '<<') return { tag: 'merge', raw, value: raw, line };
  if (NULL.test(raw)) return { ...empty(line), raw };
  if (BOOL.test(raw)) return { tag: 'bool', raw, value: raw.toLowerCase() === 'true', line };
  const value = timestamp(raw);
  if (value !== undefined) return { tag: 'timestamp', raw, value, line };
  return number(raw, line);
}

export function tagged(node, explicit) {
  const tag = explicit?.replace(/^tag:yaml\.org,2002:/, '!!');
  if (tag === undefined || tag === '!') return node;
  if (tag === '!!str' && 'raw' in node) return string(node.raw, node.line);
  if (tag.startsWith('!!') && node.tag === 'str') node = scalar(node.raw, node.line);
  const expected = tag.slice(2);
  if (tag.startsWith('!!') && tag === `!!${node.tag}`) return node;
  if (tag === '!!float' && node.tag === 'int') return { ...node, tag: 'float', value: Number(node.value) };
  if (tag === '!!binary' && 'raw' in node) return string(binaryText(node.raw), node.line);
  if (/^!!(?:null|bool|int|float|timestamp|map|seq)$/.test(tag)) {
    return { ...node, error: `cannot decode !!${node.tag} \`${node.raw ?? ''}\` as a !!${expected}` };
  }
  return 'raw' in node ? string(node.raw, node.line) : node;
}

function binaryText(raw) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const text = raw.replace(/[\r\n]/g, '');
  if (!/^(?:[A-Za-z\d+/]{4})*(?:[A-Za-z\d+/]{2}==|[A-Za-z\d+/]{3}=)?$/.test(text)) {
    yamlError('!!binary value contains invalid base64 data');
  }
  const bytes = [];
  let bits = 0;
  let acc = 0;
  for (const char of text.replace(/=+$/, '')) {
    acc = (acc << 6) | alphabet.indexOf(char);
    bits += 6;
    if (bits < 8) continue;
    bits -= 8;
    bytes.push((acc >> bits) & 255);
  }
  // Decode like JSON marshaling in Go, substituting for malformed UTF-8.
  const encoded = bytes.map((byte) => '%' + byte.toString(16).padStart(2, '0')).join('');
  return encoded.replace(/%(?:[0-7][\da-f]|[cd][\da-f](?:%[89ab][\da-f])|e[\da-f](?:%[89ab][\da-f]){2}|f[0-4](?:%[89ab][\da-f]){3}|[\da-f]{2})/g, (part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return '\uFFFD'.repeat(part.length / 3);
    }
  });
}

// Inline comments require separation from the preceding character. Quotes and
// flow collections can span lines, so the lexer handles their comments itself.
export const stripComment = (text) => text.replace(/(?:^|[ \t]+)#.*$/, '').trimEnd();

export function properties(text) {
  let anchor;
  let tag;
  for (;;) {
    const match = /^(&[^\s,[\]{}]+|!<[^>]+>|![^\s,[\]{}]*)(?:[ \t]+|$)/.exec(text);
    if (!match) return { anchor, tag, text };
    const val = match[1];
    if (val[0] === '&') anchor = val.slice(1);
    else tag = val.startsWith('!<') ? val.slice(2, -1) : val;
    text = text.slice(match[0].length);
  }
}
