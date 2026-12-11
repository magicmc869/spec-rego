import { RegoError } from '../core/errors.js';
import { builtinError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { compileRegex } from './re2.js';

function splitMatches(regex, text) {
  const parts = [];
  let from = 0;
  let partStart = 0;
  let lastMatchStart = 0;
  while (from <= text.length) {
    const match = regex.exec(text, from);
    if (match === null) break;
    const [start, end] = match.indices[0];
    // Skip empty matches at the beginning or immediately after a previous match.
    if (end !== partStart) {
      parts.push(text.slice(partStart, start));
      partStart = end;
      lastMatchStart = start;
    }
    from = end;
    if (start === end) from += text.codePointAt(end) > 0xffff ? 2 : 1;
  }
  // A zero-width match at the end already emitted the final part.
  if (lastMatchStart !== text.length) parts.push(text.slice(partStart));
  return parts;
}

function split(args, { name }) {
  const pattern = operandOf(name, 1, args[0], 'string');
  const text = operandOf(name, 2, args[1], 'string').toWellFormed();
  let regex;
  try {
    regex = compileRegex(pattern);
  } catch (error) {
    if (!(error instanceof RegoError)) throw error;
    throw builtinError(name, error.message);
  }
  if (text.length === 0 && pattern.length > 0) return [''];
  return splitMatches(regex, text);
}

defineBuiltin('regex.split', { fn: split });
