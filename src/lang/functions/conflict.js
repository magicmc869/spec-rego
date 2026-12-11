import { CODES, regoError } from '../../core/errors.js';
import { refPathText, textOf } from '../../core/text.js';

export const MAX_VALUES = 10;

function describe(value) {
  const chars = Array.from(textOf(value).replace(/ +/g, ' '));
  const suffix = chars.length > 80 ? '...' : '';
  return chars.slice(0, 80).join('') + suffix;
}

export function conflictError(path, found) {
  const message = `function ${refPathText(path)} produced conflicting values for the same inputs`;
  if (found.length < 2) return regoError(CODES.evalConflict, message);
  const listing = found.slice(0, MAX_VALUES).map(({ rule, value }) => {
    return `  ${describe(value)} at module-${rule.module}.rego:${rule.line}`;
  });
  if (found.length > MAX_VALUES) listing.push('  ...');
  return regoError(CODES.evalConflict, `${message}:\n${listing.join('\n')}`);
}
