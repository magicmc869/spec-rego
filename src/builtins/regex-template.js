import { RegoError } from '../core/errors.js';
import { builtinError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { quote } from '../core/text.js';
import { compileRegex } from './re2.js';

const NAME = 'regex.template_match';

function utf8Length(text) {
  let bytes = 0;
  for (const rune of text) {
    const point = rune.codePointAt(0);
    if (point < 0x80) bytes += 1;
    else if (point < 0x800) bytes += 2;
    else if (point < 0x10000) bytes += 3;
    else bytes += 4;
  }
  return bytes;
}

function fragmentSpans(template, start, end) {
  const spans = [];
  let opening;
  let depth = 0;
  // The delimiters are ASCII, so UTF-16 indices work for slicing the original string.
  for (let i = 0; i < template.length; i++) {
    if (template[i] === start) {
      if (depth === 0) opening = i;
      depth++;
    } else if (template[i] === end) {
      depth--;
      if (depth < 0) break;
      if (depth === 0) spans.push([opening, i]);
    }
  }
  if (depth !== 0) throw builtinError(NAME, `unbalanced braces in ${quote(template)}`);
  return spans;
}

const quoteMeta = (text) => text.replace(/[\\.+*?()[\]{}|^$]/g, '\\$&');

function templatePattern(template, spans) {
  const parts = ['^'];
  let offset = 0;
  for (const [opening, closing] of spans) {
    const fragment = template.slice(opening + 1, closing);
    // OPA checks each fragment with its own anchors before grouping it into the whole pattern.
    compileRegex(`^${fragment}$`);
    parts.push(quoteMeta(template.slice(offset, opening)), `(${fragment})`);
    offset = closing + 1;
  }
  parts.push(quoteMeta(template.slice(offset)), '$');
  return parts.join('');
}

function templateMatch(args) {
  const template = operandOf(NAME, 1, args[0], 'string');
  const subject = operandOf(NAME, 2, args[1], 'string');
  const start = operandOf(NAME, 3, args[2], 'string');
  const end = operandOf(NAME, 4, args[3], 'string');
  const startLength = utf8Length(start);
  if (startLength !== 1) {
    throw builtinError(NAME, `start delimiter has to be exactly one character long but is ${startLength} long`);
  }
  if (utf8Length(end) !== 1) {
    // OPA reports the start delimiter's byte length in this error too.
    throw builtinError(NAME, `end delimiter has to be exactly one character long but is ${startLength} long`);
  }
  const spans = fragmentSpans(template, start, end);
  try {
    return compileRegex(templatePattern(template, spans)).test(subject);
  } catch (error) {
    if (!(error instanceof RegoError)) throw error;
    throw builtinError(NAME, error.message);
  }
}

defineBuiltin(NAME, { fn: templateMatch });
