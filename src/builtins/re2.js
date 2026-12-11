import { RegoError } from '../core/errors.js';
import { builtinError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { parseRegex } from './re2/parser.js';
import { compileProgram } from './re2/program.js';

/**
 * Compile a Go regexp. exec(text, from) returns a match array with capture
 * spans in UTF-16 code units, or null. Invalid syntax throws a RegoError.
 */
export function compileRegex(pattern) {
  return compileProgram(parseRegex(pattern));
}

function match(args, { name }) {
  const pattern = operandOf(name, 1, args[0], 'string');
  const text = operandOf(name, 2, args[1], 'string');
  try {
    return compileRegex(pattern).test(text);
  } catch (error) {
    if (!(error instanceof RegoError)) throw error;
    throw builtinError(name, error.message);
  }
}

function isValid([pattern]) {
  if (typeof pattern !== 'string') return false;
  try {
    parseRegex(pattern);
    return true;
  } catch (error) {
    if (!(error instanceof RegoError)) throw error;
    return false;
  }
}

defineBuiltin('regex.match', { fn: match });
defineBuiltin('regex.is_valid', { fn: isValid });
