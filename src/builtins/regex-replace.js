import { RegoError } from '../core/errors.js';
import { builtinError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { contains, unicodeClass, union } from './re2/charset.js';
import { parseRegex } from './re2/parser.js';
import { compileProgram } from './re2/program.js';

const NAME_RUNES = union([unicodeClass('L'), unicodeClass('Nd'), [95, 95]]);
const GROUP_NUMBER = /^(?:0|[1-9][0-9]{0,8})$/;

function runeWidth(text, position) {
  return text.codePointAt(position) > 0xffff ? 2 : 1;
}

function nameEnd(template, start) {
  let end = start;
  while (end < template.length && contains(NAME_RUNES, template.codePointAt(end))) {
    end += runeWidth(template, end);
  }
  return end;
}

function replacementParts(template, names) {
  const parts = [];
  let literal = 0;
  for (let dollar = template.indexOf('$'); dollar !== -1; dollar = template.indexOf('$', literal)) {
    parts.push(template.slice(literal, dollar));
    literal = dollar + 1;
    if (template[literal] === '$') {
      parts.push('$');
      literal++;
      continue;
    }

    const braced = template[literal] === '{';
    const start = literal + Number(braced);
    const end = nameEnd(template, start);
    if (start === end || (braced && template[end] !== '}')) {
      parts.push('$');
      continue;
    }

    const name = template.slice(start, end);
    const groups = GROUP_NUMBER.test(name) ? [Number(name)] :
      names.flatMap((groupName, index) => groupName === name ? [index] : []);
    parts.push(groups);
    literal = end + Number(braced);
  }
  parts.push(template.slice(literal));
  return parts;
}

function appendReplacement(result, parts, match) {
  for (const part of parts) {
    if (typeof part === 'string') {
      result.push(part);
    } else {
      const index = part.find((group) => match[group] !== undefined);
      if (index !== undefined) result.push(match[index]);
    }
  }
}

function replace(args, { name }) {
  const text = operandOf(name, 1, args[0], 'string').toWellFormed();
  const pattern = operandOf(name, 2, args[1], 'string');
  const template = operandOf(name, 3, args[2], 'string').toWellFormed();

  let parsed;
  try {
    parsed = parseRegex(pattern);
  } catch (error) {
    if (!(error instanceof RegoError)) throw error;
    throw builtinError(name, error.message);
  }

  // Go expands a repeated name using the first participating capture with that name.
  const regexp = compileProgram(parsed);
  const parts = replacementParts(template, parsed.names);
  const result = [];
  let lastEnd = 0;
  let from = 0;
  while (from <= text.length) {
    const match = regexp.exec(text, from);
    if (match === null) break;
    const [start, end] = match.indices[0];
    // Skip an empty match immediately after a preceding match.
    if (end > lastEnd || start === 0) {
      result.push(text.slice(lastEnd, start));
      appendReplacement(result, parts, match);
      lastEnd = end;
    }
    from = start === end ? end + runeWidth(text, end) : end;
  }
  result.push(text.slice(lastEnd));
  return result.join('');
}

defineBuiltin('regex.replace', { fn: replace });
