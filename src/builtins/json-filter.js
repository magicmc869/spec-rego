import { operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { arrayOf, isArray, isObject, isSet, keyOf, objectOf, setOf } from '../core/value.js';
import { buildPathTree } from './json-filter/paths.js';

function filterObject(source, paths) {
  const entries = [];
  for (const [key, value] of source) {
    const branch = paths.get(keyOf(key));
    if (branch !== undefined) entries.push([key, filterValue(value, branch)]);
  }
  return objectOf(entries);
}

function filterArray(source, paths) {
  const items = [];
  for (let i = 0; i < source.length; i++) {
    const branch = paths.get(keyOf(String(i)));
    if (branch !== undefined) items.push(filterValue(source[i], branch));
  }
  return arrayOf(items);
}

function filterSet(source, paths) {
  const items = [];
  for (const value of source) {
    const branch = paths.get(keyOf(value));
    if (branch !== undefined) items.push(filterValue(value, branch));
  }
  return setOf(items);
}

function filterValue(value, paths) {
  // A selected scalar survives even when the path continues past it.
  if (paths === null) return value;
  if (isObject(value)) return filterObject(value, paths);
  if (isArray(value)) return filterArray(value, paths);
  if (isSet(value)) return filterSet(value, paths);
  return value;
}

function jsonFilter([source, paths], { name }) {
  operandOf(name, 1, source, 'object');
  return filterObject(source, buildPathTree(name, paths));
}

defineBuiltin('json.filter', { fn: jsonFilter });
