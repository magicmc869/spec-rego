// L096-metadata: specialize metadata calls with the annotations of their enclosing rule.

import '../compiler/annotations.js';
import { annotationPath } from '../compiler/annotations/placement.js';
import { builtinError } from '../core/operands.js';
import { defineBuiltin, extendNode, extendStage } from '../core/registry.js';
import { textOf } from '../core/text.js';
import { arrayOf, EMPTY_OBJECT, isNumber, objectOf } from '../core/value.js';
import '../eval/eval.js';
import { emitResult } from '../eval/eval/builtins.js';

const RULE = 'rego.metadata.rule';
const CHAIN = 'rego.metadata.chain';
const metadataValue = Symbol('metadataValue');

function annotationValue(value) {
  if (value === null || typeof value !== 'object' || isNumber(value)) return value;
  if (Array.isArray(value)) return arrayOf(value.map(annotationValue));
  return objectOf(Object.entries(value).map(([key, child]) => [key, annotationValue(child)]));
}

function indexAnnotations(annotations) {
  const byScope = { document: new Map(), package: new Map(), subpackages: new Map() };
  for (const { scope, path, annotation } of annotations) {
    byScope[scope]?.set(textOf(path), annotationValue(annotation));
  }
  return byScope;
}

function chainEntry(path, annotations) {
  return objectOf(annotations === undefined ? [['path', path]] : [['path', path], ['annotations', annotations]]);
}

function metadataChain(path, pkg, ruleAnnotations, byScope) {
  const rulePath = arrayOf(path.map((part) => typeof part === 'string' ? part : textOf(part)));
  // OPA lists later blocks first in the chain, but rule() selects the first block.
  const entries = ruleAnnotations.length === 0
    ? [chainEntry(rulePath)]
    : ruleAnnotations.toReversed().map((annotation) => chainEntry(rulePath, annotation));

  const document = byScope.document.get(textOf(path));
  if (document !== undefined) entries.push(chainEntry(rulePath, document));

  const pkgAnnotation = byScope.package.get(textOf(pkg));
  if (pkgAnnotation !== undefined) entries.push(chainEntry(pkg, pkgAnnotation));
  for (let length = pkg.length; length > 0; length -= 1) {
    const prefix = arrayOf(pkg.slice(0, length));
    const inherited = byScope.subpackages.get(textOf(prefix));
    if (inherited !== undefined) entries.push(chainEntry(prefix, inherited));
  }
  return arrayOf(entries);
}

function* metadataCalls(rule) {
  const pending = [rule.ref, rule.args, rule.key, rule.value, rule.body];
  while (pending.length > 0) {
    const node = pending.pop();
    if (node === null || typeof node !== 'object' || node.kind === 'Scalar') continue;
    if (node.kind === 'Call' && node.target?.kind === 'builtin' &&
        (node.target.name === RULE || node.target.name === CHAIN)) yield node;
    for (const child of Object.values(node)) pending.push(child);
  }
}

function bindRuleMetadata(mod, rule, pkg, byScope) {
  const path = annotationPath(mod, { kind: 'rule', target: rule });
  for (let branch = rule; branch !== null; branch = branch.else) {
    const ruleAnnotations = (branch.annotations ?? []).filter(({ scope }) => scope === 'rule').map(annotationValue);
    let chain;
    for (const call of metadataCalls(branch)) {
      call[metadataValue] = call.target.name === RULE
        ? ruleAnnotations[0] ?? EMPTY_OBJECT
        : chain ??= metadataChain(path, pkg, ruleAnnotations, byScope);
    }
  }
}

extendStage('annotations', (annotate) => (program) => {
  annotate(program);
  const byScope = indexAnnotations(program.annotations);
  for (const mod of program.modules) {
    const pkg = arrayOf(mod.package.path.map(({ value }) => value));
    for (const rule of mod.rules) bindRuleMetadata(mod, rule, pkg, byScope);
  }
});

extendNode('Call', (evaluate) => function* (call, env) {
  const value = call[metadataValue];
  if (value === undefined) {
    yield* evaluate(call, env);
    return;
  }
  yield* emitResult(value, call.args[0] ?? null, env);
});

// Calls in a query have no enclosing rule. The builtin evaluator applies strict error handling.
function outsideRule(_args, { name }) {
  throw builtinError(name, `the ${name} function must only be called within the scope of a rule`);
}

defineBuiltin(RULE, { fn: outsideRule });
defineBuiltin(CHAIN, { fn: outsideRule });
