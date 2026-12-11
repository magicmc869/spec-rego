import { CODES, regoError } from '../../core/errors.js';
import { evalBody, evaluate } from '../../core/eval.js';
import { arrayOf, equal, keyOf, objectOf, setOf } from '../../core/value.js';
import { scopeFor } from './scope.js';

function* values({ body, term }, env) {
  for (const bound of evalBody(body, scopeFor(body, env))) {
    for (const [value] of evaluate(term, bound)) yield value;
  }
}

export function* evalArray(node, env) {
  yield [arrayOf([...values(node, env)]), env];
}

export function* evalSet(node, env) {
  yield [setOf([...values(node, env)]), env];
}

export function* evalObject({ body, key, value }, env) {
  const entries = new Map();
  for (const bound of evalBody(body, scopeFor(body, env))) {
    for (const [val, valued] of evaluate(value, bound)) {
      for (const [k] of evaluate(key, valued)) {
        const id = keyOf(k);
        const previous = entries.get(id);
        if (previous && !equal(previous[1], val)) {
          throw regoError(CODES.evalConflict, 'object keys must be unique');
        }
        entries.set(id, [k, val]);
      }
    }
  }
  yield [objectOf([...entries.values()]), env];
}
