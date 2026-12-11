import { operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { lowerCaseRanges } from './case-reverse/lower-case-ranges.js';
import { upperCaseRanges } from './case-reverse/upper-case-ranges.js';

function caseMap(ranges) {
  const mappings = new Map();
  for (const [first, last, stride, offset] of ranges) {
    for (let point = first; point <= last; point += stride) {
      mappings.set(String.fromCodePoint(point), String.fromCodePoint(point + offset));
    }
  }
  return mappings;
}

function caseBuiltin(ranges) {
  const mappings = caseMap(ranges);
  return ([value], { name }) => {
    const input = operandOf(name, 1, value, 'string');
    let output = '';
    for (const rune of input) output += mappings.get(rune) ?? rune;
    return output;
  };
}

defineBuiltin('lower', { fn: caseBuiltin(lowerCaseRanges) });
defineBuiltin('upper', { fn: caseBuiltin(upperCaseRanges) });
defineBuiltin('strings.reverse', {
  fn: ([value], { name }) => Array.from(operandOf(name, 1, value, 'string')).reverse().join(''),
});
