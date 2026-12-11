import { ROOT_DOCUMENTS } from '../../core/syntax.js';
import { compare, compareStrings, typeName } from '../../core/value.js';

const ASSIGNMENT_TYPES = {
  Ref: 'ref',
  Call: 'call',
  SetTerm: 'set',
  ArrayCompr: 'arraycomprehension',
  ObjectCompr: 'objectcomprehension',
  SetCompr: 'setcomprehension',
  Template: 'templatestring',
};

const KEY_ORDER = [
  'Scalar', 'Template', 'Var', 'Ref', 'ArrayTerm', 'ObjectTerm', 'SetTerm',
  'ArrayCompr', 'ObjectCompr', 'SetCompr', 'Call',
];

export function rootVariable(term) {
  if (term.kind === 'Ref' && term.path.length === 0 &&
      term.head.kind === 'Var' && ROOT_DOCUMENTS.includes(term.head.name)) return term.head;
  return undefined;
}

function compareLists(a, b) {
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    const order = compareTerms(a[index], b[index]);
    if (order !== 0) return order;
  }
  return a.length - b.length;
}

function sortedEntries(term) {
  const entries = [...term.entries].sort(([a], [b]) => compareTerms(a, b));
  const distinct = [];
  for (const [key, value] of entries) {
    const previous = distinct.at(-1);
    if (previous !== undefined && compareTerms(previous[0], key) === 0) previous[1] = value;
    else distinct.push([key, value]);
  }
  return distinct;
}

function compareTerms(a, b) {
  if (a.kind !== b.kind) return KEY_ORDER.indexOf(a.kind) - KEY_ORDER.indexOf(b.kind);
  switch (a.kind) {
    case 'Scalar':
      return compare(a.value, b.value);
    case 'Var':
      return compareStrings(a.name, b.name);
    case 'Ref':
      return compareLists([a.head, ...a.path], [b.head, ...b.path]);
    case 'ArrayTerm':
      return compareLists(a.items, b.items);
    case 'ObjectTerm':
      return compareLists(sortedEntries(a).flat(), sortedEntries(b).flat());
    case 'SetTerm':
      return compareLists([...a.items].sort(compareTerms), [...b.items].sort(compareTerms));
    case 'Call':
      return compareLists([a.fn, ...a.args], [b.fn, ...b.args]);
    default:
      return compareStrings(a.text, b.text);
  }
}

export function assignPattern(term, declare, invalid) {
  switch (term.kind) {
    case 'Var':
      return declare(term);
    case 'Ref': {
      const root = rootVariable(term);
      if (root !== undefined) return { ...declare(root), text: term.text };
      break;
    }
    case 'ArrayTerm':
      return { ...term, items: term.items.map((item) => assignPattern(item, declare, invalid)) };
    case 'ObjectTerm':
      return { ...term, entries: sortedEntries(term).map(([key, value]) => [key, assignPattern(value, declare, invalid)]) };
  }
  invalid(term.kind === 'Scalar' ? typeName(term.value) : ASSIGNMENT_TYPES[term.kind]);
  return term;
}
