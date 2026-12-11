// Type compatibility for mock signatures follows OPA v1.23.0's v1/ast/check.go.
// Copyright The OPA Authors. Licensed under Apache-2.0 (see NOTICE.md).

import { arrayOf, equal, objectOf, setOf, typeName } from '../../core/value.js';

const ANY = { kind: 'any', of: [] };
const union = (of) => of.length === 1 ? of[0] : { kind: 'any', of };

function groundValue(term) {
  if (term.kind === 'Scalar') return term.value;
  if (term.kind === 'ObjectTerm') {
    const entries = term.entries.map((pair) => pair.map(groundValue));
    return entries.some((pair) => pair.includes(undefined)) ? undefined : objectOf(entries);
  }
  if (term.kind === 'ArrayTerm' || term.kind === 'SetTerm') {
    const items = term.items.map(groundValue);
    if (!items.includes(undefined)) return term.kind === 'ArrayTerm' ? arrayOf(items) : setOf(items);
  }
  return undefined;
}

function selectField(type, key) {
  const field = type.static?.find((entry) => equal(entry.key, key));
  if (field) return field.value;
  return type.dynamic?.value;
}

function objectFieldsAgree(a, b) {
  return (a.static ?? []).every(({ key, value }) => {
    const other = selectField(b, key);
    return other === undefined ? a.dynamic != null || b.dynamic != null : compatible(value, other);
  });
}

function arrayItemsAgree(a, b) {
  return (a.static ?? []).every((type, i) => compatible(type, b.static?.[i] ?? b.dynamic));
}

export function compatible(a, b) {
  if (a == null || b == null) return false;
  if (a.kind === 'any') return a.of.length === 0 || a.of.some((type) => compatible(type, b));
  if (b.kind === 'any') return compatible(b, a);
  if (a.kind !== b.kind) return false;

  switch (a.kind) {
    case 'array':
      return arrayItemsAgree(a, b) && arrayItemsAgree(b, a) &&
        (a.dynamic == null || b.dynamic == null || compatible(a.dynamic, b.dynamic));
    case 'object':
      return objectFieldsAgree(a, b) && objectFieldsAgree(b, a) &&
        (a.dynamic == null || b.dynamic == null || compatible(a.dynamic.value, b.dynamic.value));
    case 'set':
      return a.of == null || b.of == null || compatible(a.of, b.of);
    default:
      return true;
  }
}

function acceptsObject({ entries }, type) {
  if (type.dynamic == null && entries.length !== (type.static?.length ?? 0)) return false;
  return entries.every(([key, value]) => {
    const constant = groundValue(key);
    if (constant === undefined) return true;
    const field = type.static?.find((entry) => equal(entry.key, constant));
    if (field !== undefined) return accepts(value, field.value);
    return type.dynamic != null && accepts(key, type.dynamic.key) && accepts(value, type.dynamic.value);
  });
}

export function accepts(term, type) {
  if (type == null) return false;
  if (type.kind === 'any') return type.of.length === 0 || type.of.some((member) => accepts(term, member));
  if (term.kind === 'ArrayTerm' && type.kind === 'array') {
    const items = type.static ?? [];
    if (term.items.length !== items.length && type.dynamic == null) return false;
    return term.items.every((item, i) => accepts(item, items[i] ?? type.dynamic));
  }
  if (term.kind === 'SetTerm' && type.kind === 'set') {
    return term.items.every((item) => accepts(item, type.of));
  }
  if (term.kind === 'ObjectTerm' && type.kind === 'object') return acceptsObject(term, type);
  return compatible(termType(term), type);
}

export function termType(term, bindings) {
  switch (term?.kind) {
    case 'Scalar':
      return { kind: typeName(term.value) };
    case 'Var':
      return bindings?.get(term.name) ?? ANY;
    case 'ArrayTerm':
      return { kind: 'array', static: term.items.map((item) => termType(item, bindings)), dynamic: null };
    case 'SetTerm':
      return { kind: 'set', of: term.items.length === 0 ? null : union(term.items.map((item) => termType(item, bindings))) };
    case 'ObjectTerm': {
      const entries = term.entries.map(([key, value]) => ({ key: groundValue(key), value: termType(value, bindings) }));
      const fields = entries.filter(({ key }) => key !== undefined);
      const dynamic = fields.length === entries.length ? null : { key: ANY, value: ANY };
      return {
        kind: 'object',
        static: fields,
        dynamic,
      };
    }
    default:
      return ANY;
  }
}

function ruleSignature(rule) {
  const bindings = new Map();
  for (const literal of rule.body) {
    const term = literal.term;
    if (literal.negated || literal.with.length > 0 || term?.kind !== 'Call' || term.infix !== '=') continue;
    const [a, b] = term.args;
    if (a.kind === 'Var' && b.kind === 'Scalar') bindings.set(a.name, termType(b));
    if (b.kind === 'Var' && a.kind === 'Scalar') bindings.set(b.name, termType(a));
  }
  return {
    args: rule.args.map((arg) => termType(arg, bindings)),
    result: rule.value === null ? { kind: 'boolean' } : termType(rule.value, bindings),
  };
}

export function signature(callable) {
  if (callable.decl !== undefined) return callable.decl;
  const { rules, arity } = callable;
  const definitions = [];
  for (const root of [...rules.rules, rules.default]) {
    for (let rule = root; rule != null; rule = rule.else) definitions.push(ruleSignature(rule));
  }
  return {
    args: Array.from({ length: arity }, (_, index) => union(definitions.map((decl) => decl.args[index] ?? ANY))),
    result: union(definitions.map((decl) => decl.result)),
  };
}
