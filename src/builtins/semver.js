import { num } from '../core/number.js';
import { builtinError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { quote } from '../core/text.js';
import { compareStrings } from '../core/value.js';

const MAX_INT64 = '9223372036854775807';
const DECIMAL = /^[0-9]+$/;
const VERSION = /^v?(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

function compareDecimals(a, b) {
  return Math.sign(a.length - b.length) || compareStrings(a, b);
}

function parseVersion(value) {
  if (typeof value !== 'string') return undefined;
  const match = VERSION.exec(value);
  if (!match) return undefined;

  const [, major, minor, patch, prerelease] = match;
  const release = [major, minor, patch];
  if (release.some((part) => compareDecimals(part, MAX_INT64) > 0)) return undefined;

  const identifiers = prerelease?.split('.') ?? [];
  if (identifiers.some((id) => id.length > 1 && id.startsWith('0') && DECIMAL.test(id))) return undefined;
  return { release, identifiers };
}

function versionOperand(name, position, text) {
  const version = parseVersion(text);
  if (!version) throw builtinError(name, `operand ${position}: string ${quote(text)} is not a valid SemVer`);
  return version;
}

function compareIdentifiers(a, b) {
  const aIsNumeric = DECIMAL.test(a);
  const bIsNumeric = DECIMAL.test(b);
  if (aIsNumeric !== bIsNumeric) return aIsNumeric ? -1 : 1;
  if (!aIsNumeric) return compareStrings(a, b);

  // OPA's strconv.Atoi saturates on overflow for numeric prerelease identifiers.
  const aValue = compareDecimals(a, MAX_INT64) > 0 ? MAX_INT64 : a;
  const bValue = compareDecimals(b, MAX_INT64) > 0 ? MAX_INT64 : b;
  return compareDecimals(aValue, bValue);
}

function comparePrereleases(a, b) {
  if (a.length === 0 || b.length === 0) return Math.sign(b.length - a.length);
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const order = compareIdentifiers(a[i], b[i]);
    if (order !== 0) return order;
  }
  // If overflow makes distinct lists tie, OPA v1.23.0 stalls after the last identifier.
  return Math.sign(a.length - b.length);
}

defineBuiltin('semver.is_valid', { fn: ([value]) => parseVersion(value) !== undefined });

defineBuiltin('semver.compare', {
  fn([left, right], { name }) {
    const leftText = operandOf(name, 1, left, 'string');
    const rightText = operandOf(name, 2, right, 'string');
    const a = versionOperand(name, 1, leftText);
    const b = versionOperand(name, 2, rightText);
    for (let i = 0; i < a.release.length; i++) {
      const order = compareDecimals(a.release[i], b.release[i]);
      if (order !== 0) return num(order);
    }
    return num(comparePrereleases(a.identifiers, b.identifiers));
  },
});
