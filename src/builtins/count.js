import { runtimeBuiltinAlias } from '../core/catalogue.js';
import { CODES, compileErrors } from '../core/errors.js';
import { num } from '../core/number.js';
import { operandOf } from '../core/operands.js';
import { defineBuiltin, defineStage } from '../core/registry.js';
import { isNumber } from '../core/value.js';

function count([operand]) {
  const value = operandOf('count', 1, operand, 'array', 'object', 'set', 'string');
  if (Array.isArray(value)) return num(value.length);
  if (typeof value !== 'string') return num(value.size);

  let size = 0;
  for (let offset = 0; offset < value.length;) {
    const codePoint = value.codePointAt(offset);
    offset += codePoint > 0xffff ? 2 : 1;
    size += 1;
  }
  return num(size);
}

const runtimeCount = Object.freeze({ kind: 'builtin', name: runtimeBuiltinAlias('count') });
const collectionTerms = new Set(['ArrayTerm', 'ObjectTerm', 'SetTerm']);

function hasNonNumericOutputLiteral(output) {
  if (output === undefined) return false;
  if (output.kind === 'Scalar') return !isNumber(output.value);
  return collectionTerms.has(output.kind);
}

// G01 checks the input declaration. Check literal outputs before selecting runtime dispatch.
function lowerCountCalls({ modules, query }) {
  const seen = new WeakSet();
  const errors = [];
  function visit(node) {
    if (!node || typeof node !== 'object' || node.kind === 'Scalar' || seen.has(node)) return;
    seen.add(node);
    for (const child of Object.values(node)) visit(child);
    if (node.kind === 'Call' && node.target?.kind === 'builtin' && node.target.name === 'count') {
      if (hasNonNumericOutputLiteral(node.args[1])) {
        errors.push({ code: CODES.type, message: 'count: invalid argument(s)' });
      }
      node.target = runtimeCount;
    }
  }
  visit(modules);
  visit(query);
  if (errors.length > 0) throw compileErrors(errors);
}

defineBuiltin('count', { fn: count });
defineStage('lower-count-calls', lowerCountCalls);
