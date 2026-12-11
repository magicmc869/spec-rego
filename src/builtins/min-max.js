// L045-min-max: max and min over arrays and sets in Rego value order.

import { operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { compare, isSet } from '../core/value.js';
import './min-max/compat.js';

function extremum(name, direction) {
  return ([value]) => {
    const collection = operandOf(name, 1, value, 'set', 'array');
    if (isSet(collection)) return collection.values().at(direction === 1 ? -1 : 0);

    // OPA selects the last equal array element, which can preserve a different number spelling.
    let best = collection[0];
    for (let i = 1; i < collection.length; i += 1) {
      const item = collection[i];
      if (direction * compare(item, best) >= 0) best = item;
    }
    return best;
  };
}

defineBuiltin('max', { fn: extremum('max', 1) });
defineBuiltin('min', { fn: extremum('min', -1) });
