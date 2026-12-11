import { builtinError, operandError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { quote, textOf } from '../core/text.js';
import { isObject, isSet, typeName } from '../core/value.js';
import { marshal } from './json-marshal.js';

const NAME = 'json.marshal_with_options';
const MAX_DEPTH = 10_000;

function readOptions(value) {
  const options = operandOf(NAME, 2, value, 'object');
  let pretty;
  let prefix;
  let indent;
  for (const [index, [key, option]] of options.entries().entries()) {
    if (typeof key !== 'string') {
      const detail = `operand ${index} must be string but got ${typeName(key)}`;
      throw operandError(NAME, 2, `failed to stringify key ${textOf(key)} at index ${index}: ${detail}`);
    }
    switch (key) {
      case 'pretty':
        if (typeof option !== 'boolean') throw operandError(NAME, 2, 'key "pretty" failed cast to bool');
        pretty = option;
        break;
      case 'prefix':
      case 'indent':
        if (typeof option !== 'string') {
          const detail = `operand ${index} must be string but got ${typeName(option)}`;
          throw operandError(NAME, 2, `key ${quote(key)} failed cast to string: ${detail}`);
        }
        if (key === 'prefix') prefix = option;
        else indent = option;
        break;
      default:
        throw operandError(NAME, 2, `object contained unknown key ${quote(key)}`);
    }
  }
  return {
    pretty: pretty ?? (prefix !== undefined || indent !== undefined),
    prefix: prefix ?? '',
    indent: indent ?? '\t',
  };
}

function checkValueDepth(value) {
  const pending = [[value, 0]];
  while (pending.length > 0) {
    const [item, depth] = pending.pop();
    if (depth > MAX_DEPTH) throw builtinError(NAME, 'exceeded max depth');
    if (Array.isArray(item) || isSet(item)) {
      for (const child of item) pending.push([child, depth + 1]);
    } else if (isObject(item)) {
      for (const [key, child] of item) {
        // OPA serializes compound keys separately before inserting them into the JSON object.
        if (typeof key !== 'string') pending.push([key, 0]);
        pending.push([child, depth + 1]);
      }
    }
  }
}

function indentJSON(json, prefix, indent) {
  let depth = 0;
  let start = 0;
  const parts = [prefix];
  const lineBreak = () => `\n${prefix}${indent.repeat(depth)}`;
  for (let i = 0; i < json.length; i += 1) {
    switch (json[i]) {
      case '"':
        // The compact serialization guarantees a closing quote.
        i += 1;
        while (json[i] !== '"') i += json[i] === '\\' ? 2 : 1;
        continue;
      case '[':
      case '{':
        if (depth === MAX_DEPTH) throw builtinError(NAME, 'exceeded max depth');
        if (json[i + 1] === ']' || json[i + 1] === '}') {
          i += 1;
          continue;
        }
        depth += 1;
        parts.push(json.slice(start, i + 1), lineBreak());
        break;
      case ']':
      case '}':
        depth -= 1;
        parts.push(json.slice(start, i), lineBreak(), json[i]);
        break;
      case ',':
        parts.push(json.slice(start, i + 1), lineBreak());
        break;
      case ':':
        parts.push(json.slice(start, i + 1), ' ');
        break;
      default:
        continue;
    }
    start = i + 1;
  }
  parts.push(json.slice(start));
  return parts.join('');
}

function marshalWithOptions([value, options]) {
  const { pretty, prefix, indent } = readOptions(options);
  checkValueDepth(value);
  const json = marshal(value);
  return pretty ? indentJSON(json, prefix, indent) : json;
}

defineBuiltin(NAME, { fn: marshalWithOptions });
