import { builtinError, operandError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { textOf } from '../core/text.js';
import { arrayOf, compareStrings, isArray, isObject, isSet, isString, objectOf } from '../core/value.js';
import { escapeQuery, unescapeBytes, utf8Text } from './urlquery/escape.js';

const JSON_ESCAPES = new Map([
  ['&', '\\u0026'], ['<', '\\u003c'], ['>', '\\u003e'], ['\u2028', '\\u2028'], ['\u2029', '\\u2029'],
]);

function quoteJSON(text) {
  return JSON.stringify(text).replace(/[&<>\u2028\u2029]/g, (char) => JSON_ESCAPES.get(char));
}

// OPA converts dynamic non-string keys to compact Go JSON before passing them to net/url.
function jsonKey(value) {
  if (isString(value)) return quoteJSON(value);
  if (isArray(value)) return `[${value.map(jsonKey).join(',')}]`;
  if (isSet(value)) return jsonKey(value.values());
  if (isObject(value)) {
    const entries = byStringKey(value);
    return `{${sortedKeys(entries).map((key) => `${quoteJSON(key)}:${jsonKey(entries.get(key))}`).join(',')}}`;
  }
  return textOf(value);
}

function byStringKey(object) {
  const entries = new Map();
  for (const [key, value] of object) entries.set(isString(key) ? key : jsonKey(key), value);
  return entries;
}

const sortedKeys = (map) => [...map.keys()].sort(compareStrings);

function encodeObject([operand], { name }) {
  const entries = byStringKey(operandOf(name, 1, operand, 'object'));
  const pairs = [];
  const invalidValue = () => operandError(name, 1, 'values must be string, array[string], or set[string]');
  for (const key of sortedKeys(entries)) {
    const value = entries.get(key);
    let values;
    if (isString(value)) values = [value];
    else if (isArray(value)) values = value;
    else if (isSet(value)) values = value.values();
    else throw invalidValue();

    const escapedKey = escapeQuery(key);
    for (const item of values) {
      if (!isString(item)) throw invalidValue();
      pairs.push(`${escapedKey}=${escapeQuery(item)}`);
    }
  }
  return pairs.join('&');
}

function decodeObject([operand], { name }) {
  const query = operandOf(name, 1, operand, 'string');
  const pairs = query.split('&', 10_001);
  if (pairs.length > 10_000) throw builtinError(name, 'number of URL query parameters exceeded limit');
  if (query.includes(';')) throw builtinError(name, 'invalid semicolon separator in query');

  const entries = new Map();
  for (const pair of pairs) {
    if (pair === '') continue;
    const equals = pair.indexOf('=');
    const key = unescapeBytes(equals < 0 ? pair : pair.slice(0, equals), name);
    const value = equals < 0 ? '' : utf8Text(unescapeBytes(pair.slice(equals + 1), name));
    if (!entries.has(key)) entries.set(key, []);
    entries.get(key).push(value);
  }
  return objectOf(sortedKeys(entries).map((key) => [utf8Text(key), arrayOf(entries.get(key))]));
}

defineBuiltin('urlquery.encode', { fn: ([value], { name }) => escapeQuery(operandOf(name, 1, value, 'string')) });
defineBuiltin('urlquery.decode', {
  fn: ([value], { name }) => utf8Text(unescapeBytes(operandOf(name, 1, value, 'string'), name)),
});
defineBuiltin('urlquery.encode_object', { fn: encodeObject });
defineBuiltin('urlquery.decode_object', { fn: decodeObject });
