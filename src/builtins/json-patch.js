import { operandError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { textOf } from '../core/text.js';
import { equal, isArray, isObject, isString, typeName } from '../core/value.js';
import { Edit, patchError } from './json-patch/edit.js';

function required(operation, attribute) {
  const value = operation.get(attribute);
  if (value === undefined) throw patchError(`missing required attribute '${attribute}'`);
  return value;
}

function parsePath(path) {
  if (isArray(path)) return path;
  if (!isString(path)) {
    throw operandError('json.patch', 2,
      `must be one of {set, array} containing string paths or array of path segments but got ${typeName(path)}`);
  }
  if (path === '') return [];
  return path.replace(/^\/+/, '').split('/').map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'));
}

function copyOrMove(root, operation, path, move) {
  const from = parsePath(required(operation, 'from'));
  const value = root.at(from).render();
  if (move) root.remove(from);
  root.add(path, value);
}

function test(root, operation, path) {
  const found = root.at(path).render();
  const expected = required(operation, 'value');
  if (found === undefined || !equal(found, expected)) {
    const foundText = found === undefined ? '<nil>' : textOf(found);
    throw patchError(`value from EditTree != patch value.\n\nExpected: ${textOf(expected)}\n\nFound: ${foundText}`);
  }
}

function apply(root, operation) {
  if (!isObject(operation)) {
    throw patchError('must be an array of JSON-Patch objects, but at least one element is not an object');
  }
  const rawPath = required(operation, 'path');
  const op = required(operation, 'op');
  if (!isString(op)) throw patchError(`attribute 'op' must be a string but found: ${typeName(op)}`);
  const path = parsePath(rawPath);

  switch (op) {
    case 'remove': root.remove(path); break;
    case 'replace':
      root.remove(path);
      root.add(path, required(operation, 'value'));
      break;
    case 'add': root.add(path, required(operation, 'value')); break;
    case 'copy':
    case 'move': copyOrMove(root, operation, path, op === 'move'); break;
    case 'test': test(root, operation, path); break;
    default: throw patchError(`unrecognized op: '${op}'`);
  }
}

defineBuiltin('json.patch', {
  fn([document, operations], { name }) {
    operandOf(name, 2, operations, 'array');
    const root = new Edit(document);
    for (const operation of operations) apply(root, operation);
    return root.render();
  },
});

defineBuiltin('json.pointer_escape', {
  fn([value], { name }) {
    return operandOf(name, 1, value, 'string').replaceAll('~', '~0').replaceAll('/', '~1');
  },
});
