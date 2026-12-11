import { operandElementError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { isSet, isString } from '../core/value.js';

// Replace unpaired UTF-16 surrogates as OPA does when reading UTF-8.
function prefixMatches(value, prefix) {
  return value.toWellFormed().startsWith(prefix.toWellFormed());
}

function suffixMatches(value, suffix) {
  return value.toWellFormed().endsWith(suffix.toWellFormed());
}

function matchStrings(matches) {
  return ([value, affix], { name }) => matches(
    operandOf(name, 1, value, 'string'),
    operandOf(name, 2, affix, 'string'),
  );
}

function stringList(name, pos, operand) {
  operandOf(name, pos, operand, 'string', 'set', 'array');
  if (isString(operand)) return [operand];
  const values = isSet(operand) ? operand.values() : operand;
  for (const value of values) {
    if (!isString(value)) throw operandElementError(name, pos, operand, value, 'string');
  }
  return values;
}

function matchAnyStrings(matches) {
  return ([values, affixes], { name }) => {
    // Validate both operands before a match or an empty collection can short-circuit.
    const strings = stringList(name, 1, values);
    const candidates = stringList(name, 2, affixes);
    return strings.some((value) => candidates.some((affix) => matches(value, affix)));
  };
}

defineBuiltin('startswith', { fn: matchStrings(prefixMatches) });
defineBuiltin('endswith', { fn: matchStrings(suffixMatches) });
defineBuiltin('strings.any_prefix_match', { fn: matchAnyStrings(prefixMatches) });
defineBuiltin('strings.any_suffix_match', { fn: matchAnyStrings(suffixMatches) });
