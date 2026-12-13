// Rule-conflict checks adapted from Open Policy Agent v1.23.0, v1/ast/compile.go.
// Copyright 2016 The OPA Authors. Apache License 2.0, reproduced in NOTICE.md.

import { CODES, compileErrors } from '../core/errors.js';
import { defineStage, extendStage } from '../core/registry.js';
import { compareStrings, equal } from '../core/value.js';
import { compareRefs, conflictTree, location, locationText, orderedChildren, refText } from './rule-conflicts/model.js';
import { withConflictChecks } from './rule-conflicts/modules.js';

const errorLimit = 10;

function overlaps(a, b) {
  return a.slice(0, b.length).every((part, i) =>
    part.name !== undefined || b[i].name !== undefined || equal(part.value, b[i].value));
}

function kindsConflict(definitions) {
  const first = definitions[0];
  const complete = (definition) => definition.ground && !definition.multi;
  if (definitions.some((definition) => definition.arity !== first.arity || complete(definition) !== complete(first))) {
    return true;
  }
  const multi = definitions.filter((definition) => definition.multi);
  if (multi.some((definition) => definition.ground !== multi[0].ground)) return true;
  const single = definitions.filter((definition) => !definition.multi);
  return multi.some((left) => single.some((right) => overlaps(left.ref, right.ref)));
}

function* descendants(node, functionsOnly) {
  for (const child of orderedChildren(node)) {
    for (const definition of child.definitions) {
      if (!functionsOnly || definition.arity > 0) yield definition;
    }
    yield* descendants(child, functionsOnly);
  }
}

function descendantConflict(node) {
  if (node.children.size === 0) return [];
  const functionsOnly = !node.definitions.some(({ ground }) => ground);
  const conflicts = [...descendants(node, functionsOnly)].sort((a, b) => compareRefs(a.ref, b.ref));
  const prefixes = [];
  for (const definition of conflicts) {
    const previous = prefixes.at(-1);
    if (previous === undefined || compareRefs(previous.ref, definition.ref.slice(0, previous.ref.length)) !== 0) {
      prefixes.push(definition);
    }
  }
  return prefixes;
}

const ruleName = ({ ref }) => refText('data', ref);

function ruleConflict(node) {
  const definitions = node.definitions;
  const name = ruleName(definitions.at(-1));
  const nested = descendantConflict(node);
  if (nested.length > 0) {
    const lines = nested.map((definition) => `  rule ${ruleName(definition)} at ${locationText(definition)}`);
    return { message: `rule ${name} conflicts with:\n${lines.join('\n')}`, at: definitions[0] };
  }
  if (kindsConflict(definitions)) return { message: `conflicting rules ${name} found`, at: definitions[0] };

  const defaults = definitions.filter(({ rule }) => rule.default);
  if (defaults.length > 1) {
    const locations = defaults.map(locationText).join(', ');
    return { message: `multiple default rules ${name} found at ${locations}`, at: { file: defaults[0].file } };
  }
  return undefined;
}

function* nodes(node) {
  yield node;
  for (const child of orderedChildren(node)) yield* nodes(child);
}

function* packageConflicts(node) {
  if (node.packages.length === 0) return;
  for (const definition of node.definitions) {
    const { file, head, ground } = definition;
    if (!ground) continue;
    const name = refText(head[0].value, head.slice(1));
    for (const { path } of node.packages) {
      const packageName = refText(path[0].value, path.slice(1));
      yield { message: `package ${packageName} conflicts with rule ${name} defined at ${locationText(definition)}`,
        at: { file } };
    }
  }
}

function* conflicts(root) {
  for (const node of nodes(root)) {
    if (node.definitions.length === 0) continue;
    const conflict = ruleConflict(node);
    if (conflict !== undefined) yield conflict;
  }
  for (const node of nodes(root)) yield* packageConflicts(node);
}

function compareErrors(a, b) {
  return compareStrings(a.file, b.file) || a.line - b.line || a.col - b.col || compareStrings(a.message, b.message);
}

export function checkRuleConflicts(program) {
  const errors = [];
  for (const { message, at } of conflicts(conflictTree(program.modules))) {
    errors.push({ code: CODES.type, message, ...location(at.file, at.rule) });
    if (errors.length === errorLimit) break;
  }
  if (errors.length === 0) return;
  errors.sort(compareErrors);
  if (errors.length === errorLimit) errors.push({ code: CODES.compile, message: 'error limit reached' });
  throw compileErrors(errors);
}

defineStage('conflicts', checkRuleConflicts);
extendStage('modules', (compile) => withConflictChecks(compile, checkRuleConflicts));
