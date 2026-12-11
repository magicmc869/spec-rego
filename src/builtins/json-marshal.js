import { defineBuiltin } from '../core/registry.js';
import { compareStrings, typeName } from '../core/value.js';

function quoteJSON(value) {
  // Go's encoding/json escapes these characters even inside object keys.
  return JSON.stringify(value.toWellFormed()).replace(/[<>&\u2028\u2029]/gu,
    (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
}

function objectEntries(value) {
  const byKey = new Map();
  // OPA converts non-string keys to JSON before sorting the emitted keys.
  // If keys collide after conversion, the later entry in Rego order wins.
  for (const [key, item] of value) {
    byKey.set(typeof key === 'string' ? key : marshal(key), item);
  }
  return [...byKey].sort(([a], [b]) => compareStrings(a, b));
}

function pushItems(pending, items) {
  pending.push(']');
  for (let i = items.length - 1; i >= 0; i -= 1) {
    pending.push({ value: items[i] });
    if (i > 0) pending.push(',');
  }
}

function pushEntries(pending, entries) {
  pending.push('}');
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const [key, value] = entries[i];
    pending.push({ value }, `${quoteJSON(key)}:`);
    if (i > 0) pending.push(',');
  }
}

/** Return the compact JSON text that OPA's json.marshal writes for a Rego value. */
export function marshal(value) {
  const parts = [];
  const pending = [{ value }];
  while (pending.length > 0) {
    const next = pending.pop();
    if (typeof next === 'string') {
      parts.push(next);
      continue;
    }

    const item = next.value;
    switch (typeName(item)) {
      case 'null':
      case 'boolean':
        parts.push(String(item));
        break;
      case 'number':
        parts.push(item.text);
        break;
      case 'string':
        parts.push(quoteJSON(item));
        break;
      case 'array':
      case 'set':
        parts.push('[');
        pushItems(pending, Array.isArray(item) ? item : item.values());
        break;
      case 'object':
        parts.push('{');
        pushEntries(pending, objectEntries(item));
        break;
    }
  }
  return parts.join('');
}

defineBuiltin('json.marshal', { fn: ([value]) => marshal(value) });
