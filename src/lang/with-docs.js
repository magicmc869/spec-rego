import { evaluate } from '../core/eval.js';
import { defineNode, defineStage, extendNode, extendStage, hookOf, specialOf } from '../core/registry.js';
import { classifyTarget, extendWithChecks, namesFunction } from './with-docs/targets.js';
import { scopedDataRef, withData } from './with-docs/data.js';
import { evalDocumentLiteral } from './with-docs/literals.js';
import { replace } from './with-docs/replace.js';
import './with-docs/comprehensions.js';

function* replacements(modifiers, env, index = 0, resolved = []) {
  if (index === modifiers.length) {
    yield [resolved, env];
    return;
  }
  const { target, value } = modifiers[index];
  const entry = classifyTarget(target, env.ctx.program.tree);
  // A function name is passed through for the function override hook.
  if (entry.root === 'function' && namesFunction(value, env.ctx.program.tree)) {
    resolved[index] = { ...entry, target, value };
    yield* replacements(modifiers, env, index + 1, resolved);
    return;
  }
  for (const [replacement, bound] of evaluate(value, env)) {
    resolved[index] = { ...entry, target, value: replacement };
    yield* replacements(modifiers, bound, index + 1, resolved);
  }
}

function scopedContext(ctx, entries) {
  let input = ctx.input;
  for (const { root, path, value } of entries) {
    if (root === 'input') input = replace(input, path, value);
  }

  const documents = entries.filter(({ root }) => root === 'data');
  let overrides = ctx.overrides;
  for (const { root, target, value } of entries) {
    if (root === 'function') overrides = hookOf('with-function')(target, value, ctx.derive({ overrides }));
  }
  return withData(ctx, { input, overrides }, documents);
}

function* withReplacements(literal, env) {
  for (const [entries, bound] of replacements(literal.with, env)) {
    const context = scopedContext(bound.ctx, entries);
    yield bound.withContext(context);
  }
}

function* evaluateWith(literal, env) {
  const inner = { ...literal, with: [] };
  for (const scoped of withReplacements(literal, env)) {
    for (const result of evalDocumentLiteral(inner, scoped)) yield result.withContext(env.ctx);
  }
}

function capturesValue(literal) {
  if (literal.kind !== 'Expr' || literal.negated) return false;
  const { target } = literal.term;
  return target?.kind !== 'builtin' || specialOf(target.name) === undefined;
}

function* evaluateWithQuery({ literal }, env) {
  if (!capturesValue(literal)) {
    for (const result of evaluateWith(literal, env)) yield [true, result];
    return;
  }
  for (const scoped of withReplacements(literal, env)) {
    for (const [value, result] of evaluate(literal.term, scoped)) {
      if (value !== false || scoped.frame === env.frame) yield [value, result.withContext(env.ctx)];
    }
  }
}

function prepareQuery(program) {
  // The query runner visits the term and its items for captures and bindings.
  // Expose modifier values there while keeping the original literal text.
  program.query = program.query.map((literal) => {
    if (literal.with.length === 0) return literal;
    const expression = literal.kind === 'Expr' ? literal.term : literal;
    const items = [expression, ...literal.with.map(({ value }) => value)];
    const term = { kind: 'WithQuery', text: literal.text, literal, items };
    return { kind: 'Expr', text: literal.text, term, negated: false, with: [] };
  });
}

defineNode('With', evaluateWith);
defineNode('WithQuery', evaluateWithQuery);
defineStage('with-query', prepareQuery);

extendStage('modules', extendWithChecks);

extendNode('Ref', (evaluateRef) => (term, env) => {
  if (term.head.kind === 'Var' && term.head.name === 'data') {
    const scoped = scopedDataRef(term, env, evaluateRef);
    if (scoped !== undefined) return scoped;
  }
  return evaluateRef(term, env);
});
