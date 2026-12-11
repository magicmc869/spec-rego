import { CODES, regoError } from '../../core/errors.js';
import { equal, isSet, keyOf, objectOf, setOf } from '../../core/value.js';

function conflict() {
  throw regoError(CODES.evalConflict, 'object keys must be unique');
}

export function toObject(branch) {
  return objectOf(Array.from(branch.values(), (entry) => [entry.key, entryValue(entry)]));
}

function entryValue(entry) {
  if (entry.children !== undefined) return toObject(entry.children);
  if (entry.elements !== undefined) return setOf(entry.elements.values());
  return entry.value;
}

function descend(branch, key) {
  const id = keyOf(key);
  const entry = branch.get(id);
  if (entry !== undefined) {
    if (entry.children === undefined) conflict();
    return entry.children;
  }
  const children = new Map();
  branch.set(id, { key, children });
  return children;
}

function insertElement(branch, id, key, entry, value) {
  if (entry?.elements !== undefined) {
    const elementId = keyOf(value);
    if (!entry.elements.has(elementId)) entry.elements.set(elementId, value);
    return;
  }

  const previous = entry === undefined ? [] : entryValue(entry);
  if (entry !== undefined && !isSet(previous)) conflict();
  const elements = new Map(Array.from(previous, (element) => [keyOf(element), element]));
  if (!elements.has(keyOf(value))) elements.set(keyOf(value), value);
  branch.set(id, { key: entry?.key ?? key, elements });
}

export function insert(branch, keys, value, set) {
  for (const key of keys.slice(0, -1)) branch = descend(branch, key);
  const key = keys.at(-1);
  const id = keyOf(key);
  const entry = branch.get(id);
  if (set) insertElement(branch, id, key, entry, value);
  else if (entry === undefined) branch.set(id, { key, value });
  else if (!equal(entryValue(entry), value)) conflict();
}
