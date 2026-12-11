// Copyright The OPA Authors. Apache-2.0 (see NOTICE.md).
// Structural unification follows v1/ast/check.go in OPA v1.23.0.

import { equal } from '../../core/value.js';
import { groundValue } from './ground.js';
import { ANY, arrayItem, compatible, incomplete, select, union } from './types.js';

function forParts(term, visit) {
  if (term.kind === 'ObjectTerm') return term.entries.flat().every(visit);
  return term.items.every(visit);
}

function matchObject(scope, term, type, widen) {
  if (!type.dynamic && term.entries.length !== (type.static?.length ?? 0)) return false;
  return term.entries.every(([key, value]) => {
    const constant = groundValue(key);
    const field = constant === undefined ? ANY : select(type, constant);
    return constrain(scope, value, field, widen);
  });
}

function matchComposite(scope, term, type, widen) {
  if (type.kind === 'any') {
    if (!type.of.length) return forParts(term, (part) => constrain(scope, part, ANY, true));
    const matches = type.of.map((member) => matchComposite(scope, term, member, true));
    return matches.includes(true);
  }
  switch (term.kind) {
    case 'ArrayTerm':
      return type.kind === 'array' && (type.dynamic || term.items.length === type.static?.length) &&
        term.items.every((part, index) => constrain(scope, part, arrayItem(type, index), widen));
    case 'ObjectTerm':
      return type.kind === 'object' && matchObject(scope, term, type, widen);
    case 'SetTerm':
      return type.kind === 'set' && term.items.every((part) => constrain(scope, part, type.of, widen));
    default:
      return false;
  }
}

export function constrain(scope, term, type, widen = false) {
  if (!type) return false;
  if (term.kind === 'Var') {
    const current = scope.vars.get(term.name);
    if (!current || widen) {
      scope.bind(term, widen ? union([current, type]) : type);
      return true;
    }
    return compatible(current, type);
  }
  if (term.kind === 'ArrayTerm' || term.kind === 'ObjectTerm' || term.kind === 'SetTerm') {
    return matchComposite(scope, term, type, widen);
  }
  return compatible(scope.type(term), type);
}

function matchTwoObjects(scope, a, b) {
  return a.entries.length === b.entries.length && a.entries.every(([key, value]) => {
    const ground = groundValue(key);
    const pair = b.entries.find(([other]) => {
      const candidate = groundValue(other);
      return ground !== undefined && candidate !== undefined && equal(ground, candidate);
    });
    return pair ? unify(scope, value, pair[1]) : ground === undefined;
  });
}

export function unify(scope, a, b, left = scope.type(a), right = scope.type(b), link = false) {
  if (!incomplete(left) && !incomplete(right)) return compatible(left, right);
  if (!incomplete(left)) return constrain(scope, b, left);
  if (!incomplete(right)) return constrain(scope, a, right);
  if (a.kind === 'ArrayTerm' && b.kind === 'ArrayTerm') {
    return a.items.length === b.items.length && a.items.every((item, i) => unify(scope, item, b.items[i]));
  }
  if (a.kind === 'ObjectTerm' && b.kind === 'ObjectTerm') return matchTwoObjects(scope, a, b);
  inferUnknown(scope, a, b, left, right, link);
  return true;
}

function inferUnknown(scope, a, b, left, right, link) {
  if (a.kind === 'Var' && b.kind === 'Var') {
    if (link) scope.link(a, b);
    else {
      scope.bind(a, ANY);
      scope.bind(b, ANY);
    }
  } else if (a.kind === 'Var' && right) {
    constrain(scope, b, ANY);
    scope.bind(a, scope.type(b) ?? right);
  } else if (b.kind === 'Var' && left) {
    constrain(scope, a, ANY);
    scope.bind(b, scope.type(a) ?? left);
  }
}
