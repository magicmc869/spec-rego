// Type compatibility follows OPA v1.23.0 (v1/ast/check.go and v1/types/types.go).
// Copyright The OPA Authors. Apache-2.0, whose license text is in NOTICE.md.

import { equal, isNumber, RegoObject, RegoSet, typeName } from '../../core/value.js';

export const ANY = { kind: 'any', of: [] };
export const NUMBER = { kind: 'number' };
export const STRING = { kind: 'string' };
export const BOOLEAN = { kind: 'boolean' };

export const arrayType = (items, dynamic = null) => ({ kind: 'array', static: items, dynamic });
export const setType = (of) => ({ kind: 'set', of });
export const objectType = (fields, dynamic = null) => ({ kind: 'object', static: fields, dynamic });
export function valueType(value) {
  if (Array.isArray(value)) return arrayType(value.map(valueType));
  if (value instanceof RegoObject) return objectType(value.entries().map(([key, entry]) => ({ key, value: valueType(entry) })));
  if (value instanceof RegoSet) return setType(union(value.values().map(valueType)));
  return { kind: typeName(value) };
}

export function union(types) {
  const members = types.flatMap((type) => type?.kind === 'any' && type.of.length ? type.of : [type])
    .filter(Boolean);
  if (members.some((type) => type.kind === 'any')) return ANY;
  const distinct = [...new Map(members.map((type) => [JSON.stringify(type), type])).values()];
  if (distinct.length < 2) return distinct[0];
  return { kind: 'any', of: distinct };
}

export function arrayItem(type, index) {
  return type.static?.[index] ?? type.dynamic ?? undefined;
}

function selectArray(type, key) {
  if (!isNumber(key) || !/^-?\d{1,19}$/.test(key.text)) return undefined;
  const index = BigInt(key.text);
  if (index < 0n || index > 9223372036854775807n) return undefined;
  return arrayItem(type, Number(index));
}

export function select(type, key) {
  switch (type?.kind) {
    case 'any':
      return type.of.length ? union(type.of.map((member) => select(member, key))) : ANY;
    case 'array':
      return selectArray(type, key);
    case 'object': {
      const field = type.static?.find((entry) => equal(entry.key, key));
      if (field) return field.value;
      return type.dynamic && compatible(type.dynamic.key, valueType(key)) ? type.dynamic.value : undefined;
    }
    case 'set': {
      const item = valueType(key);
      return compatible(type.of, item) ? item : undefined;
    }
    default:
      return undefined;
  }
}

export function keys(type) {
  switch (type?.kind) {
    case 'any':
      return type.of.length ? union(type.of.map(keys)) : ANY;
    case 'array':
      return NUMBER;
    case 'object':
      return union([...(type.static ?? []).map(({ key }) => valueType(key)), type.dynamic?.key]);
    case 'set':
      return type.of;
    default:
      return undefined;
  }
}

export function values(type) {
  switch (type?.kind) {
    case 'any':
      return type.of.length ? union(type.of.map(values)) : ANY;
    case 'array':
      return union([...(type.static ?? []), type.dynamic]);
    case 'object':
      return union([...(type.static ?? []).map((field) => field.value), type.dynamic?.value]);
    case 'set':
      return type.of;
    default:
      return undefined;
  }
}

export function emptyCollection(type) {
  switch (type?.kind) {
    case 'array':
    case 'object':
      return !type.static?.length && !type.dynamic;
    case 'set':
      return !type.of;
    default:
      return false;
  }
}

function arraysCompatible(left, right) {
  return (left.static ?? []).every((item, index) => compatible(item, arrayItem(right, index))) &&
    (right.static ?? []).every((item, index) => compatible(item, arrayItem(left, index))) &&
    (!left.dynamic || !right.dynamic || compatible(left.dynamic, right.dynamic));
}

function fieldsCompatible(source, other) {
  return (source.static ?? []).every(({ key, value }) => {
    const expected = select(other, key);
    return expected ? compatible(value, expected) : Boolean(source.dynamic || other.dynamic);
  });
}

export function compatible(left, right) {
  if (!left || !right) return false;
  if (left.kind === 'any') return !left.of.length || left.of.some((item) => compatible(item, right));
  if (right.kind === 'any') return compatible(right, left);
  if (left.kind !== right.kind) return false;
  switch (left.kind) {
    case 'array':
      return arraysCompatible(left, right);
    case 'object':
      return fieldsCompatible(left, right) && fieldsCompatible(right, left) &&
        (!left.dynamic || !right.dynamic || compatible(left.dynamic.value, right.dynamic.value));
    case 'set':
      return !left.of || !right.of || compatible(left.of, right.of);
    default:
      return true;
  }
}

export function incomplete(type) {
  if (!type) return true;
  switch (type.kind) {
    case 'any':
      return type.of.some(incomplete);
    case 'array':
      return Boolean(type.static?.some(incomplete) || (type.dynamic && incomplete(type.dynamic)));
    case 'object':
      return Boolean(type.static?.some(({ value }) => incomplete(value)) ||
        (type.dynamic && (incomplete(type.dynamic.key) || incomplete(type.dynamic.value))));
    default:
      return false;
  }
}

export function mergeRuleTypes(left, right) {
  if (left?.kind === 'set' && right.kind === 'set') return setType(union([left.of, right.of]));
  if (left?.kind === 'object' && right.kind === 'object' && !left.static?.length && !right.static?.length) {
    if (!left.dynamic) return right;
    if (!right.dynamic) return left;
    return objectType(null, {
      key: union([left.dynamic.key, right.dynamic.key]),
      value: mergeRuleTypes(left.dynamic.value, right.dynamic.value),
    });
  }
  return union([left, right]);
}
