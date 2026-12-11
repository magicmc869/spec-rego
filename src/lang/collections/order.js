import { compare, compareStrings } from '../../core/value.js';

const order = {
  Scalar: 0,
  Template: 1,
  Var: 2,
  Ref: 3,
  ArrayTerm: 4,
  ObjectTerm: 5,
  SetTerm: 6,
  ArrayCompr: 7,
  ObjectCompr: 8,
  SetCompr: 9,
  Call: 10,
};

function compareList(a, b, compareItem = compareTerm) {
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++) {
    const difference = compareItem(a[i], b[i]);
    if (difference !== 0) return difference;
  }
  return a.length - b.length;
}

function comparePart(a, b) {
  if (typeof a === 'string') return typeof b === 'string' ? compareStrings(a, b) : -1;
  if (typeof b === 'string') return 1;
  return compareTerm(a, b);
}

function compareTerm(a, b) {
  if (a.kind !== b.kind) return order[a.kind] - order[b.kind];
  switch (a.kind) {
    case 'Scalar': return compare(a.value, b.value);
    case 'Var': return compareStrings(a.name, b.name);
    case 'Ref': return compareTerm(a.head, b.head) || compareList(a.path, b.path);
    case 'SetTerm':
    case 'ArrayTerm': return compareList(a.items, b.items);
    case 'ObjectTerm': return compareList(a.entries, b.entries, (x, y) => compareList(x, y));
    case 'Call': return compareTerm(a.fn, b.fn) || compareList(a.args, b.args);
    case 'Template': return compareList(a.parts, b.parts, comparePart);
    default: return compareStrings(a.text, b.text);
  }
}

// Stable sorting keeps the original spelling of equal keys and set members.
export function setItems(items) {
  items.sort(compareTerm);
  return items.filter((item, i) => i === 0 || compareTerm(items[i - 1], item) !== 0);
}

export function objectEntries(entries) {
  entries.sort(([a], [b]) => compareTerm(a, b));
  const unique = [];
  for (const [key, value] of entries) {
    const last = unique.at(-1);
    if (last && compareTerm(last[0], key) === 0) last[1] = value;
    else unique.push([key, value]);
  }
  return unique;
}
