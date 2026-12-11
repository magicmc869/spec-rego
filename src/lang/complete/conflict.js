import { CODES, regoError } from '../../core/errors.js';
import { KEYWORDS } from '../../core/syntax.js';
import { textOf } from '../../core/text.js';

export const MAX_CONFLICT_VALUES = 10;

const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;
const needsQuoting = /[\\\p{Cc}]/u;

function pathSegment(key) {
  if (typeof key !== 'string') return `[${textOf(key)}]`;
  if (identifier.test(key) && !KEYWORDS.includes(key)) return `.${key}`;
  // OPA's reference formatter writes keys verbatim unless they contain a backslash or a control.
  return needsQuoting.test(key) ? `[${textOf(key)}]` : `["${key}"]`;
}

function valueText(value) {
  const runes = [...textOf(value).replace(/ +/g, ' ')];
  return runes.length > 80 ? `${runes.slice(0, 80).join('')}...` : runes.join('');
}

export function conflictError(path, found) {
  const lines = found.slice(0, MAX_CONFLICT_VALUES).map(({ rule, value }) => {
    return `  ${valueText(value)} at module-${rule.module}.rego:${rule.line}`;
  });
  if (found.length > MAX_CONFLICT_VALUES) lines.push('  ...');
  return regoError(CODES.evalConflict, `rule data${path.map(pathSegment).join('')} produced conflicting values:\n${lines.join('\n')}`);
}
