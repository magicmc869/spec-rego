import { groundValue } from './ground.js';
import { constrain } from './patterns.js';
import { childAt, termText } from './syntax.js';
import { ANY, NUMBER, STRING, compatible, emptyCollection, keys, objectType, select, values } from './types.js';

function extent(node, rules) {
  if (node.rules) return rules.typeFor(node.rules);
  const fields = [];
  for (const child of node.children.values()) {
    if (child.rules?.kind === 'function') continue;
    fields.push({ key: child.key, value: extent(child, rules) });
  }
  return objectType(fields, { key: STRING, value: ANY });
}

function documentHead(scope, ref) {
  if (ref.head.kind !== 'Var') return [scope.type(ref.head), 0];
  if (ref.head.name === 'input') return [ANY, 0];
  if (ref.head.name !== 'data') return [scope.type(ref.head), 0];
  let node = scope.rules.tree;
  if (!node.children.size && !node.rules) return [ANY, 0];
  let offset = 0;
  while (offset < ref.path.length) {
    const part = ref.path[offset];
    const key = groundValue(part);
    if (!node.rules && node.children.size) {
      if (!scope.inRule && offset < 2 && key !== undefined && typeof key !== 'string') return [null, offset];
      if (part.kind === 'Var' && !constrain(scope, part, STRING)) return [null, offset];
    }
    if (key === undefined) return [node.rules ? extent(node, scope.rules) : ANY, offset];
    const child = childAt(node, key);
    if (!child) return [node.rules ? extent(node, scope.rules) : ANY, offset];
    node = child;
    offset++;
  }
  return [extent(node, scope.rules), offset];
}

function follow(scope, type, part) {
  if (type.kind === 'function') return undefined;
  const key = groundValue(part);
  if (emptyCollection(type)) {
    if (part.kind === 'Scalar') return undefined;
    const known = scope.type(part);
    if (part.kind === 'Var' && !known) scope.bind(part, ANY);
    return type.kind === 'array' && known && part.kind === 'Var' && !compatible(known, NUMBER) ? undefined : ANY;
  }
  if (part.kind === 'Scalar') return select(type, key);
  const allowed = keys(type);
  if (!allowed) return undefined;
  if (part.kind === 'Var') return constrain(scope, part, allowed) ? values(type) : undefined;
  const known = scope.type(part);
  return !known || compatible(allowed, known) ? values(type) : undefined;
}

export function referenceType(scope, ref) {
  const [head, offset] = documentHead(scope, ref);
  if (head === null) {
    scope.error(`undefined ref: ${termText(ref)}`);
    return undefined;
  }
  let type = head ?? ANY;
  if (type.kind === 'function') {
    scope.error(`function ${termText(ref)} used as reference, not called`);
    return undefined;
  }
  for (const part of ref.path.slice(offset)) {
    scope.type(part);
    type = follow(scope, type, part);
    if (!type) {
      scope.error(`undefined ref: ${termText(ref)}`);
      return undefined;
    }
  }
  return type;
}
