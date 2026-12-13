import { evaluate } from '../../core/eval.js';
import { isObject, objectOf } from '../../core/value.js';

function replaceDocument(document, path, value, offset) {
  if (offset === path.length) return value;
  const key = path[offset];
  const old = isObject(document) ? document : objectOf();
  return objectOf([...old, [key, replaceDocument(old.get(key), path, value, offset + 1)]]);
}

function* replace(modifiers, index, documents, env) {
  if (index === modifiers.length) {
    yield [documents, env];
    return;
  }
  const { target, value } = modifiers[index];
  const name = target.head.name;
  const path = target.path.map((part) => part.value);
  if ((name !== 'input' && name !== 'data') || path.includes(undefined)) return;
  for (const [replacement, bound] of evaluate(value, env)) {
    const changed = replaceDocument(documents[name], path, replacement, 0);
    yield* replace(modifiers, index + 1, { ...documents, [name]: changed }, bound);
  }
}

export function* evaluateTemplateWith(node, env) {
  const { input, data } = env.ctx;
  for (const [documents, bound] of replace(node.modifiers, 0, { input, data }, env)) {
    const scoped = bound.withContext(env.ctx.derive(documents));
    for (const [value, result] of evaluate(node.term, scoped)) yield [value, result.withContext(env.ctx)];
  }
}
