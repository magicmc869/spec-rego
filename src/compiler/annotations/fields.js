import { num } from '../../core/number.js';
import { quote } from '../../core/text.js';
import { parseQuery } from '../../parser/parser.js';
import { normalizeRef } from './resource-url.js';
import { yamlError } from './yaml-value.js';

const FIELD_TYPES = new Map([
  ['scope', 'string'], ['title', 'string'], ['description', 'string'], ['entrypoint', 'bool'],
  ['authors', '[]interface {}'], ['organizations', '[]string'], ['related_resources', '[]interface {}'],
  ['schemas', '[]map[string]interface {}'], ['custom', 'map[string]interface {}'],
]);
const UNMARSHAL = 'yaml: unmarshal errors:\n  ';

function typeError(errors, node, type) {
  const raw = node.raw;
  const repr = raw === undefined ? '' : ` \`${raw.length > 10 ? raw.slice(0, 7) + '...' : raw}\``;
  errors.push(`line ${node.line}: cannot unmarshal !!${node.tag}${repr} into ${type}`);
}

function checkTag(node) {
  if (node.error !== undefined) yamlError(node.error);
}

function distinctKeys(node, errors) {
  const previous = new Map();
  let duplicate = false;
  for (const [key] of node.entries) {
    // The decoder checks the scalar's spelling regardless of its resolved tag.
    const spelling = key.raw ?? '';
    if (previous.has(spelling)) {
      const first = previous.get(spelling);
      errors.push(`line ${key.line}: mapping key ${quote(spelling)} already defined at line ${first}`);
      duplicate = true;
    } else previous.set(spelling, key.line);
  }
  return !duplicate;
}

function stringValue(node, errors) {
  checkTag(node);
  if (node.tag === 'null') return undefined;
  if (node.raw !== undefined) return node.raw;
  typeError(errors, node, 'string');
  return undefined;
}

function boolValue(node, errors) {
  if (node.tag === 'bool') return node.value;
  if (node.tag === 'str') {
    if (/^(?:y|Y|yes|Yes|YES|on|On|ON)$/.test(node.raw)) return true;
    if (/^(?:n|N|no|No|NO|off|Off|OFF)$/.test(node.raw)) return false;
  }
  typeError(errors, node, 'bool');
  return undefined;
}

function yamlMap(node, errors, stringKeys = false) {
  const map = new Map();
  if (!distinctKeys(node, errors)) return map;
  const merges = [];
  for (const [key, value] of node.entries) {
    checkTag(key);
    if (key.tag === 'merge') {
      merges.push(value);
      continue;
    }
    if (key.raw === undefined) yamlError(`invalid map key: ${key.tag === 'seq' ? '[]interface {}' : 'map[interface {}]interface {}'}`);
    const keyValue = stringKeys ? key.raw : key.value;
    map.set(keyValue ?? '', decodeAny(value, errors));
  }
  for (const merge of merges) {
    for (const value of merge.tag === 'seq' ? merge.items : [merge]) {
      if (value.tag !== 'map') yamlError('map merge requires map or sequence of maps as the value');
      for (const [key, item] of yamlMap(value, errors, stringKeys)) {
        if (!map.has(key)) map.set(key, item);
      }
    }
  }
  return map;
}

function decodeAny(node, errors) {
  checkTag(node);
  if (node.tag === 'map') return yamlMap(node, errors);
  if (node.tag === 'seq') return node.items.map((item) => decodeAny(item, errors));
  return node.value;
}

function decodeItem(item, type, errors) {
  checkTag(item);
  if (type === '[]string') return stringValue(item, errors);
  if (type === '[]interface {}' || item.tag === 'null') return decodeAny(item, errors);
  if (item.tag === 'map') return yamlMap(item, errors, true);
  typeError(errors, item, 'map[string]interface {}');
  return undefined;
}

function decodeField(node, type, errors) {
  checkTag(node);
  if (node.tag === 'null') return undefined;
  if (type === 'string') return stringValue(node, errors);
  if (type === 'bool') return boolValue(node, errors);
  if (type.startsWith('[]') && node.tag === 'seq') {
    return node.items.map((item) => decodeItem(item, type, errors)).filter((item) => item !== undefined);
  }
  if (type === 'map[string]interface {}' && node.tag === 'map') return yamlMap(node, errors, true);
  typeError(errors, node, type);
  return undefined;
}

function decodeRoot(node, errors) {
  checkTag(node);
  const fields = new Map();
  if (node.tag === 'null') return fields;
  if (node.tag !== 'map') {
    typeError(errors, node, 'ast.rawAnnotation');
    return fields;
  }
  if (!distinctKeys(node, errors)) return fields;
  const merges = [];
  for (const [key, value] of node.entries) {
    checkTag(key);
    if (key.tag === 'merge') {
      merges.push(value);
      continue;
    }
    const type = FIELD_TYPES.get(key.raw);
    if (type !== undefined) fields.set(key.raw, decodeField(value, type, errors));
  }
  for (const merge of merges) {
    for (const value of merge.tag === 'seq' ? merge.items : [merge]) {
      if (value.tag !== 'map') yamlError('map merge requires map or sequence of maps as the value');
      for (const [key, field] of decodeRoot(value, errors)) {
        if (!fields.has(key)) fields.set(key, field);
      }
    }
  }
  return fields;
}

function goString(value) {
  if (typeof value === 'string') return value;
  if (value === null) return '%!s(<nil>)';
  if (value instanceof Map) {
    const keys = [...value.keys()].sort();
    return `map[${keys.map((key) => `${goString(key)}:${goString(value.get(key))}`).join(' ')}]`;
  }
  if (Array.isArray(value)) return `[${value.map(goString).join(' ')}]`;
  const types = { boolean: 'bool', bigint: 'int', number: 'float64' };
  return `%!s(${types[typeof value]}=${value})`;
}

function optionalText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function author(value) {
  let name;
  let email;
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) throw new Error('author is an empty string');
    const parts = /^(.*)<([^<>]*)>$/s.exec(text);
    name = (parts?.[1] ?? text).trim();
    email = parts?.[2].trim();
  } else if (value instanceof Map) {
    name = optionalText(value.get('name'));
    email = optionalText(value.get('email'));
    if (!name && !email) throw new Error("'name' and/or 'email' values required in object");
  } else throw new Error('invalid value type, must be string or map');
  return { ...(name ? { name } : {}), ...(email ? { email } : {}) };
}

function resource(value) {
  if (typeof value === 'string') return { ref: normalizeRef(value) };
  if (!(value instanceof Map)) throw new Error('invalid value type, must be string or map');
  const ref = optionalText(value.get('ref'));
  if (!ref) throw new Error("'ref' value required in object");
  const description = optionalText(value.get('description'));
  return { ref: normalizeRef(ref), ...(description ? { description } : {}) };
}

function definitions(items, kind, decode) {
  return items.map((item) => {
    try {
      return decode(item);
    } catch (error) {
      throw new Error(`invalid ${kind} definition ${goString(item)}: ${error.message}`, { cause: error });
    }
  });
}

function reference(text, roots, label) {
  let query;
  try {
    query = parseQuery(text);
  } catch {
    throw new Error(`invalid ${label} reference`);
  }
  const term = query[0]?.term;
  if (query.length === 1 && term && !query[0].negated && query[0].with?.length === 0) {
    if (term?.kind === 'Var' && roots.includes(term.name)) return [term.name];
    if (term?.kind === 'Ref' && roots.includes(term.head.name)) {
      return [term.head.name, ...term.path.map((seg) => typeof seg.value === 'string' ? seg.value : seg.text)];
    }
  }
  throw new Error(`invalid ${label} reference`);
}

function jsonValue(value) {
  if (typeof value === 'bigint' || (typeof value === 'number' && Number.isFinite(value))) return num(value);
  if (Array.isArray(value)) return value.map(jsonValue);
  if (value instanceof Map) return Object.fromEntries([...value].map(([key, entry]) => [String(key), jsonValue(entry)]));
  return value;
}

function schema(value) {
  const [key, declaration] = value?.entries().next().value ?? [];
  if (key === undefined) throw new Error('invalid document reference');
  const path = reference(key, ['input', 'data'], 'document');
  if (typeof declaration === 'string') return { path, schema: reference(declaration, ['schema'], 'schema') };
  if (declaration instanceof Map) return { path, definition: jsonValue(declaration) };
  throw new Error(`invalid schema declaration for path ${quote(key)}`);
}

export function decodeAnnotation(node) {
  const errors = [];
  const fields = decodeRoot(node, errors);
  if (errors.length > 0) throw new Error(UNMARSHAL + errors.join('\n  '));
  const out = {};
  for (const key of ['scope', 'title', 'description', 'entrypoint']) {
    const value = fields.get(key);
    if (value) out[key] = value;
  }
  const authors = fields.get('authors');
  const organizations = fields.get('organizations');
  const resources = fields.get('related_resources');
  const schemas = fields.get('schemas');
  const custom = fields.get('custom');
  if (resources?.length) out.related_resources = definitions(resources, 'related-resource', resource);
  if (authors?.length) out.authors = definitions(authors, 'author', author);
  if (organizations?.length) out.organizations = organizations;
  if (schemas?.length) out.schemas = schemas.map(schema);
  if (custom?.size) out.custom = jsonValue(custom);
  return out;
}
