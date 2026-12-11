import { CODES, compileErrors, regoError } from '../core/errors.js';
import { defineStage } from '../core/registry.js';
import { KEYWORDS, LOGIC_KEYWORDS, ROOT_DOCUMENTS } from '../core/syntax.js';
import { refPathText } from '../core/text.js';
import { compareStrings, typeName } from '../core/value.js';
import { resolveRuleAliases } from './imports/rewrite.js';

const compileErrorLimit = 10;
const futureKeywords = ['and', 'contains', 'every', 'if', 'in', 'not', 'or'];

function importName(entry) {
  return entry.alias ?? entry.path.path.at(-1)?.value ?? entry.path.head.name;
}

function pathText({ head, path }) {
  return head.name + refPathText(path.map((segment) => segment.value)).slice('data'.length);
}

function checkSegments({ path }) {
  for (const segment of path) {
    if (segment.kind === 'Scalar' && typeof segment.value === 'string') continue;
    const token = segment.kind === 'Scalar' ? typeName(segment.value) : segment.kind.replace(/Term$/, '').toLowerCase();
    throw regoError(CODES.parse, `unexpected ${token} token: expecting string`);
  }
}

function checkControlImport({ path, alias }, logic) {
  const root = path.head.name;
  const [first, second] = path.path.map((segment) => segment.value);
  if (root === 'rego' && (path.path.length !== 1 || (first !== 'v1' && first !== 'v2'))) {
    throw regoError(CODES.parse, `invalid import \`${pathText(path)}\`, must be one of: \`rego.v1\`, \`rego.v2\``);
  }
  if (root === 'future' && first !== 'keywords') {
    throw regoError(CODES.parse, 'invalid import, must be `future.keywords`');
  }
  if (alias !== null) throw regoError(CODES.parse, `\`${root}\` imports cannot be aliased`);
  if (root === 'rego') {
    if (first === 'v2') LOGIC_KEYWORDS.forEach((keyword) => logic.add(keyword));
    return;
  }
  // OPA checks the keyword immediately after future.keywords and accepts a string suffix.
  if (second === undefined) LOGIC_KEYWORDS.forEach((keyword) => logic.add(keyword));
  else if (!futureKeywords.includes(second)) {
    throw regoError(CODES.parse, `unexpected keyword, must be one of [${futureKeywords.join(' ')}]`);
  } else if (LOGIC_KEYWORDS.includes(second)) logic.add(second);
}

function checkImportSyntax(entry, logic) {
  checkSegments(entry.path);
  if (logic.has(entry.alias)) throw regoError(CODES.parse, `unexpected ${entry.alias} keyword: expected var`);
  if (ROOT_DOCUMENTS.includes(entry.alias)) {
    throw regoError(CODES.parse, `unexpected import alias, must not be a reserved name, got: ${entry.alias}`);
  }
  if (!ROOT_DOCUMENTS.includes(entry.path.head.name)) {
    checkControlImport(entry, logic);
    return;
  }
  if (entry.alias === null && KEYWORDS.includes(importName(entry))) {
    throw regoError(CODES.parse, `unexpected import path, must not end with a keyword, got: ${importName(entry)}` +
      ' (hint: import a different path or use an alias)');
  }
}

function checkDuplicateAliases(imports, errors) {
  const first = new Map();
  for (const entry of imports) {
    // An explicit wildcard alias is fresh on each declaration.
    if (entry.alias === '_') continue;
    const name = importName(entry);
    if (first.has(name)) {
      const original = first.get(name);
      const alias = original.alias === null ? '' : ` as ${original.alias}`;
      errors.push({ code: CODES.compile, message: `import must not shadow import ${pathText(original.path)}${alias}` });
    } else {
      first.set(name, entry);
    }
  }
}

function resolveModuleImports(mod) {
  const aliases = new Map();
  for (const entry of mod.imports) {
    if (entry.alias !== '_' && ROOT_DOCUMENTS.includes(entry.path.head.name)) {
      aliases.set(importName(entry), entry.path);
    }
  }
  if (aliases.size > 0) mod.rules.forEach((rule) => resolveRuleAliases(rule, aliases));
  // Consume resolved imports so the modules stage does not resolve them a second time.
  mod.imports = [];
}

export function resolveImports(program) {
  const files = program.modules.map((mod, index) => [`module-${index}.rego`, mod]);
  files.sort(([left], [right]) => compareStrings(left, right));
  const errors = [];
  for (const [, mod] of files) {
    const logic = new Set();
    for (const entry of mod.imports) checkImportSyntax(entry, logic);
    checkDuplicateAliases(mod.imports, errors);
  }
  if (errors.length >= compileErrorLimit) {
    throw compileErrors([...errors.slice(0, compileErrorLimit), { code: CODES.compile, message: 'error limit reached' }]);
  }
  if (errors.length > 0) throw compileErrors(errors);

  for (const [, mod] of files) resolveModuleImports(mod);
}

defineStage('imports', resolveImports);
