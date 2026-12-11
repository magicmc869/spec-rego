import { arrayOf, objectOf, setOf } from '../../core/value.js';

function collectionValue(items, build) {
  const values = items.map(groundValue);
  return values.includes(undefined) ? undefined : build(values);
}

/** Returns the value of a literal term when every part is ground. */
export function groundValue(term) {
  switch (term.kind) {
    case 'Scalar':
      return term.value;
    case 'ArrayTerm':
      return collectionValue(term.items, arrayOf);
    case 'SetTerm':
      return collectionValue(term.items, setOf);
    case 'ObjectTerm': {
      const pairs = term.entries.map(([key, value]) => [groundValue(key), groundValue(value)]);
      return pairs.some((pair) => pair.includes(undefined)) ? undefined : objectOf(pairs);
    }
    default:
      return undefined;
  }
}
