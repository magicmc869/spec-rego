import { CODES, regoError } from '../../core/errors.js';
import { refPathText, textOf } from '../../core/text.js';

export const MAX_CONFLICT_VALUES = 10;

function valueText(value) {
  const runes = [...textOf(value).replace(/ +/g, ' ')];
  return runes.length > 80 ? `${runes.slice(0, 80).join('')}...` : runes.join('');
}

export function conflictError(path, found) {
  const lines = found.slice(0, MAX_CONFLICT_VALUES).map(({ rule, value }) => {
    return `  ${valueText(value)} at module-${rule.module}.rego:${rule.line}`;
  });
  if (found.length > MAX_CONFLICT_VALUES) lines.push('  ...');
  return regoError(CODES.evalConflict, `rule ${refPathText(path)} produced conflicting values:\n${lines.join('\n')}`);
}
