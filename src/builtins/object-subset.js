import { CODES, regoError } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';
import { equal, isArray, isObject, isSet, typeName } from '../core/value.js';

function containsSlice(superset, subset) {
  for (let start = 0; start <= superset.length - subset.length; start += 1) {
    if (subset.every((value, index) => equal(superset[start + index], value))) return true;
  }
  return false;
}

function containsSet(superset, subset) {
  for (const value of subset) {
    if (!superset.has(value)) return false;
  }
  return true;
}

function arrayContainsSet(superset, subset) {
  // OPA counts matching array elements, including repeated values.
  let matches = 0;
  for (const value of superset) {
    if (subset.has(value)) matches += 1;
    if (matches === subset.size) return true;
  }
  return false;
}

function containsValue(superset, subset) {
  if (superset === undefined || typeName(superset) !== typeName(subset)) return false;
  if (isArray(subset)) return containsSlice(superset, subset);
  if (isSet(subset)) return containsSet(superset, subset);
  if (isObject(subset)) {
    for (const [key, value] of subset) {
      if (!containsValue(superset.get(key), value)) return false;
    }
    return true;
  }
  return equal(superset, subset);
}

function objectSubset([superset, subset], { name }) {
  if (isArray(superset) && isSet(subset)) return arrayContainsSet(superset, subset);
  const collection = isObject(superset) || isArray(superset) || isSet(superset);
  if (collection && typeName(superset) === typeName(subset)) return containsValue(superset, subset);
  throw regoError(CODES.evalType, `${name}: both arguments object.subset must be of the same type or array and set`);
}

defineBuiltin('object.subset', { fn: objectSubset });
