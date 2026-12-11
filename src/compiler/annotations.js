// L095-annotations: read METADATA blocks and associate their scopes with Rego declarations.

import { CODES, RegoError, compileErrors } from '../core/errors.js';
import { defineStage, extendStage } from '../core/registry.js';
import { compareStrings, keyOf } from '../core/value.js';
import { decodeAnnotation } from './annotations/fields.js';
import { annotationPath, blocks, isMarker, statements } from './annotations/placement.js';
import { parseYaml } from './annotations/yaml.js';
import './modules.js';

const TARGETS = new Map([
  ['rule', 'rule'], ['document', 'rule'], ['package', 'package'], ['subpackages', 'package'],
]);

function inferScope(annotation, kind) {
  if (annotation.scope !== undefined) return annotation.scope;
  if (annotation.entrypoint && kind === 'rule') return 'document';
  return kind ?? '';
}

function scopeErrors(scope, kind, entrypoint) {
  const errors = [];
  const target = TARGETS.get(scope);
  if (target === undefined) {
    errors.push(`invalid annotation scope '${scope}'. Use one of 'rule', 'document', 'package', or 'subpackages'`);
  } else if (kind !== target) {
    const actual = kind ? ` (have ${kind})` : '';
    errors.push(`annotation scope '${scope}' must be applied to ${target}${actual}`);
  }
  if (entrypoint && scope !== 'document' && scope !== 'package') {
    errors.push(`annotation entrypoint applied to non-document or package scope '${scope}'`);
  }
  return errors;
}

function readModule(mod, file, parseErrors) {
  const annotations = [];
  const declarations = statements(mod);
  let index = 0;
  for (const { line, lines } of blocks(mod.comments)) {
    let annotation;
    try {
      if (lines.every((text) => text.trim() === '')) {
        throw new Error('expected METADATA block, found whitespace');
      }
      annotation = decodeAnnotation(parseYaml(lines));
    } catch (error) {
      parseErrors.push({ code: CODES.parse, message: error.message });
      continue;
    }
    while (index < declarations.length && declarations[index].line <= line) index += 1;
    const statement = declarations[index];
    const scope = inferScope(annotation, statement?.kind);
    const errors = scopeErrors(scope, statement?.kind, annotation.entrypoint);
    for (const message of errors) parseErrors.push({ code: CODES.parse, message });
    if (errors.length === 0) {
      annotation.scope = scope;
      annotations.push({ scope, path: annotationPath(mod, statement), annotation, target: statement.target, file, line });
    }
  }
  return annotations;
}

function redeclarations(annotations) {
  const seen = new Map();
  const errors = [];
  for (const { scope, path, file, line } of annotations) {
    if (scope === 'rule') continue;
    const key = scope + ':' + keyOf(path);
    const first = seen.get(key);
    if (first) {
      errors.push({
        code: CODES.type,
        message: `${scope} annotation redeclared: ${first.file}:${first.line}`,
      });
    } else seen.set(key, { file, line });
  }
  return errors;
}

function readProgram(program) {
  const modules = program.modules.map((mod, index) => ({ mod, file: `module-${index}.rego` }))
    .filter(({ mod }) => mod.comments?.some(isMarker))
    .sort((a, b) => compareStrings(a.file, b.file));
  const parseErrors = [];
  const annotations = modules.flatMap(({ mod, file }) => readModule(mod, file, parseErrors));
  if (parseErrors.length > 0) throw compileErrors(parseErrors);
  return annotations;
}

/** Parse and validate all module annotations before publishing the resolved attachments. */
export function parseAnnotations(program) {
  const annotations = readProgram(program);
  const typeErrors = redeclarations(annotations);
  if (typeErrors.length > 0) throw compileErrors(typeErrors);
  const attachments = new Map();
  for (const { target, annotation } of annotations) {
    let entries = attachments.get(target);
    if (entries === undefined) {
      entries = [];
      attachments.set(target, entries);
    }
    entries.push(annotation);
  }
  for (const [target, entries] of attachments) target.annotations = entries;
  program.annotations = annotations;
}

defineStage('annotations', parseAnnotations);

// OPA reports malformed annotations during module parsing, before the
// reference and safety checks bundled into the modules stage here.
extendStage('modules', (compile) => (program) => {
  try {
    compile(program);
  } catch (error) {
    if (error instanceof RegoError) readProgram(program);
    throw error;
  }
});
