// L031-safety: compile bodies in dependency order and report unbound variables.

import { CODES, compileErrors } from '../core/errors.js';
import { defineStage } from '../core/registry.js';
import { compareStrings } from '../core/value.js';
import { bindPattern, read, readExpression } from './safety/terms.js';

function finishScope(result, terms, ctx, missing) {
  const inner = { ...ctx, safe: result.safe, edits: result.edits };
  for (const name of result.missing) missing.add(name);
  for (const term of terms) read(term, inner, missing);
  for (const [body, ordered] of result.edits) ctx.edits.set(body, ordered);
}

function comprehension(term, ctx, missing) {
  const result = orderBody(term.body, ctx);
  finishScope(result, term.kind === 'ObjectCompr' ? [term.key, term.value] : [term.term], ctx, missing);
}

function readIteration(lit, ctx, missing) {
  read(lit.domain, ctx, missing, !lit.negated);
  if (missing.size > 0) return;
  const inner = lit.kind === 'Every' ? { ...ctx, safe: new Set(ctx.safe) } : ctx;
  if (lit.key) bindPattern(lit.key, inner, missing);
  bindPattern(lit.value, inner, missing);
  if (lit.kind === 'Every') finishScope(orderBody(lit.body, inner), [], ctx, missing);
}

function readBranches(lit, ctx, missing) {
  const left = orderBody(lit.left, ctx);
  const right = orderBody(lit.right, lit.kind === 'And' ? { ...ctx, safe: left.safe } : ctx);
  finishScope(left, [], ctx, missing);
  finishScope(right, [], ctx, missing);
  for (const name of right.safe) {
    if (lit.kind === 'And' || left.safe.has(name)) ctx.safe.add(name);
  }
}

function readLiteral(lit, ctx, missing) {
  for (const mod of lit.with ?? []) read(mod.value, ctx, missing, false);
  if (missing.size > 0) return;
  switch (lit.kind) {
    case 'Expr': readExpression(lit.term, ctx, missing, lit.negated); break;
    case 'SomeIn':
    case 'Every': readIteration(lit, ctx, missing); break;
    case 'And':
    case 'Or': readBranches(lit, ctx, missing); break;
    default: break;
  }
}

function analyze(lit, ctx) {
  const attempt = { ...ctx, safe: new Set(ctx.safe), edits: new Map() };
  let missing;
  let previousSize;
  // A later element of a pattern can ground an earlier alias in the same expression.
  do {
    previousSize = attempt.safe.size;
    attempt.edits.clear();
    missing = new Set();
    readLiteral(lit, attempt, missing);
  } while (missing.size > 0 && attempt.safe.size > previousSize);
  return { ...attempt, missing };
}

function orderBody(body, ctx) {
  const ordered = [];
  const edits = new Map();
  let safe = ctx.safe;
  let pending = body;
  // Scan in source order on each pass. Newly safe literals go after the work
  // that has already been scheduled on this pass.
  while (pending.length > 0) {
    const skipped = [];
    const missing = new Set();
    for (const lit of pending) {
      const attempt = analyze(lit, { ...ctx, safe });
      if (attempt.missing.size === 0) {
        ordered.push(lit);
        safe = attempt.safe;
        for (const [nested, order] of attempt.edits) edits.set(nested, order);
      } else {
        skipped.push(lit);
        for (const name of attempt.missing) missing.add(name);
      }
    }
    if (skipped.length === pending.length) return { safe, edits, missing };
    pending = skipped;
  }
  if (ordered.some((lit, i) => lit !== body[i])) edits.set(body, ordered);
  return { safe, edits, missing: new Set() };
}

function checkRule(rule, ctx, missing) {
  const initial = { ...ctx, safe: new Set(ctx.safe) };
  for (const arg of rule.args ?? []) bindPattern(arg, initial, missing);
  const result = orderBody(rule.body, initial);
  finishScope(result, [...rule.ref.path, rule.key, rule.value], ctx, missing);
  if (rule.else) checkRule(rule.else, ctx, missing);
}

function unsafeErrors(missing) {
  const names = new Set([...missing].map((name) => name.startsWith('_$') ? '_' : name));
  return [...names].map((name) => ({ code: CODES.unsafeVar, message: `var ${name} is unsafe` }));
}

/** Check and reorder the resolved program. Keep declarations for module checks on a retry. */
export function checkSafety(program, { keepDeclarations = false } = {}) {
  const edits = new Map();
  const ctx = { tree: program.tree, safe: new Set(['data', 'input']), comprehension, edits };
  const missing = new Set();
  const modules = program.modules.map((mod, i) => [`module-${i}.rego`, mod]);
  modules.sort(([a], [b]) => compareStrings(a, b));
  for (const [, mod] of modules) {
    for (const rule of mod.rules) checkRule(rule, ctx, missing);
  }
  finishScope(orderBody(program.query, ctx), [], ctx, missing);
  if (missing.size > 0) throw compileErrors(unsafeErrors(missing));
  for (const [body, ordered] of edits) body.splice(0, body.length, ...ordered);
  if (!keepDeclarations && program.query.some((lit) => lit.kind !== 'Some')) {
    program.query = program.query.filter((lit) => lit.kind !== 'Some');
  }
}

defineStage('safety', checkSafety);
