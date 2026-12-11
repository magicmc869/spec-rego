import './cidr-matches/sets.js';
import { num } from '../core/number.js';
import { builtinError } from '../core/operands.js';
import { builtinOf, defineBuiltin } from '../core/registry.js';
import { arrayOf, isArray, isObject, isSet, isString, setOf } from '../core/value.js';

function* entries(value) {
  if (isString(value)) yield [value, value];
  else if (isObject(value)) yield* value;
  else if (isSet(value)) {
    for (const item of value) yield [item, item];
  } else if (isArray(value)) {
    for (const [index, item] of value.entries()) yield [num(index), item];
  }
}

function addressOf(value, name, position) {
  if (isString(value)) return value;
  if (isArray(value) && value.length > 0) return value[0];
  throw builtinError(name, `operand ${position}: element must be string or non-empty array`);
}

function cidrContainsMatches([left, right], context) {
  const { name } = context;
  const contains = builtinOf('net.cidr_contains').fn;
  const matches = [];
  for (const [leftKey, leftValue] of entries(left)) {
    const cidr = addressOf(leftValue, name, 1);
    for (const [rightKey, rightValue] of entries(right)) {
      const address = addressOf(rightValue, name, 2);
      if (contains([cidr, address], context)) matches.push(arrayOf([leftKey, rightKey]));
    }
  }
  return setOf(matches);
}

defineBuiltin('net.cidr_contains_matches', { fn: cidrContainsMatches });
