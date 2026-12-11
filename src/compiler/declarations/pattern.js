import { ROOT_DOCUMENTS } from '../../core/syntax.js';
import { compare, keyOf, typeName } from '../../core/value.js';

const TERM_KINDS = [
  'Scalar', 'Template', 'Var', 'Ref', 'ArrayTerm', 'ObjectTerm', 'SetTerm',
  'ArrayCompr', 'ObjectCompr', 'SetCompr', 'Call',
];
const TERM_NAMES = {
  Ref: 'ref',
  Call: 'call',
  SetTerm: 'set',
  ArrayCompr: 'arraycomprehension',
  ObjectCompr: 'objectcomprehension',
  SetCompr: 'setcomprehension',
  Template: 'templatestring',
};

function keyParts(term) {
  switch (term.kind) {
    case 'Scalar': return [term.value];
    case 'Var': return [term.name];
    case 'Ref': return [termKey(term.head), ...term.path.map(termKey)];
    case 'ArrayTerm': return term.items.map(termKey);
    case 'SetTerm': return term.items.map(termKey).sort(compare);
    case 'ObjectTerm': return orderedEntries(term).map(([key, value]) => [termKey(key), termKey(value)]);
    case 'Call': return [termKey(term.fn), ...term.args.map(termKey)];
    default: return [term.text];
  }
}

function termKey(term) {
  return [String(TERM_KINDS.indexOf(term.kind)).padStart(2, '0'), ...keyParts(term)];
}

// OPA visits object entries in key order and keeps the last value for a repeated key.
export function orderedEntries(term) {
  const entries = new Map();
  for (const entry of term.entries) {
    const key = termKey(entry[0]);
    entries.set(keyOf(key), { key, entry });
  }
  return [...entries.values()].sort((a, b) => compare(a.key, b.key)).map(({ entry }) => entry);
}

export function isDocumentRoot(term) {
  return term.kind === 'Ref' && term.path.length === 0 &&
    term.head.kind === 'Var' && ROOT_DOCUMENTS.includes(term.head.name);
}

export function assignmentTargets(term, declare, invalid) {
  if (term.kind === 'Var' || isDocumentRoot(term)) {
    declare(term.kind === 'Var' ? term : term.head);
  } else if (term.kind === 'ArrayTerm') {
    for (const item of term.items) assignmentTargets(item, declare, invalid);
  } else if (term.kind === 'ObjectTerm') {
    for (const [, value] of orderedEntries(term)) assignmentTargets(value, declare, invalid);
  } else {
    invalid(term.kind === 'Scalar' ? typeName(term.value) : TERM_NAMES[term.kind]);
  }
}
