import { num } from '../core/number.js';
import { defineBuiltin } from '../core/registry.js';
import { arrayOf, isArray, isObject, isSet } from '../core/value.js';

function* walk(value, path) {
  yield arrayOf([path, value]);

  if (isArray(value)) {
    for (const [index, child] of value.entries()) {
      yield* walk(child, arrayOf([...path, num(index)]));
    }
  } else if (isObject(value)) {
    for (const [key, child] of value) {
      yield* walk(child, arrayOf([...path, key]));
    }
  } else if (isSet(value)) {
    for (const child of value) {
      yield* walk(child, arrayOf([...path, child]));
    }
  }
}

defineBuiltin('walk', { relation: ([value]) => walk(value, arrayOf()) });
