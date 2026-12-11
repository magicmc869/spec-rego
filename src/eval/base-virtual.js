import { groundPrefix } from '../compiler/modules/safety.js';
import { CODES, regoError } from '../core/errors.js';
import { defineHook, extendStage, hookOf, ruleOf } from '../core/registry.js';
import { isArray, isObject, objectOf } from '../core/value.js';

function mergeValues(base, virtual) {
  if (base === undefined) return virtual;
  if (!isObject(base) || !isObject(virtual) || virtual.size === 0) return base;
  if (base.size === 0) return virtual;

  const entries = base.entries().map(([key, value]) => [key, mergeValues(value, virtual.get(key))]);
  for (const [key, value] of virtual) {
    if (!base.has(key)) entries.push([key, value]);
  }
  return objectOf(entries);
}

function merge(base, node, ctx) {
  const virtual = hookOf('extent')(node, ctx);
  if (node.path.length === 0 && isObject(base) && base.has('system')) {
    base = objectOf(base.entries().filter(([key]) => key !== 'system'));
  }
  return mergeValues(base, virtual);
}

defineHook('merge', merge);

function basePathConflicts(base, path, isFunction) {
  let value = base;
  for (const key of path) {
    if (value === undefined) return false;
    if (isArray(value)) return true;
    if (!isObject(value)) return isFunction;
    value = value.get(key);
  }
  return isFunction && value !== undefined;
}

// The credited API already checks ordinary document collisions. It skips
// functions and lets string-keyed rule paths descend into base arrays.
function checkBasePaths({ modules }, base) {
  if (!isObject(base) || base.size === 0) return;
  for (const index of Object.keys(modules).sort()) {
    const module = modules[index];
    const prefix = module.package.path.map((segment) => segment.value);
    for (const rule of module.rules) {
      const path = [...prefix, rule.ref.head.name, ...groundPrefix(rule.ref)];
      if (!path.every((key) => typeof key === 'string')) continue;
      if (basePathConflicts(base, path, rule.kind === 'function')) {
        throw regoError(CODES.compile, `conflicting rule for data path ${path.join('/')} found`);
      }
    }
  }
}

defineHook('check-base-paths', checkBasePaths);

// A ref in a partial object value can bind the key used by the head.
// Put the value in the body so the credited safety check sees that binding.
function liftObjectValue(rule) {
  const { key, value } = rule;
  if (rule.kind !== 'object' || key?.kind !== 'Var' || value?.kind !== 'Ref') return;
  if (!value.path.some((segment) => segment.kind === 'Var' && segment.name === key.name)) return;
  const name = '$object_value';
  const output = { kind: 'Var', name, text: name };
  const domain = { kind: 'ArrayTerm', items: [value], text: value.text };
  rule.body.push({ kind: 'SomeIn', key: null, value: output, domain, text: value.text, negated: false, with: [] });
  rule.value = output;
}

extendStage('modules', (compile) => (program) => {
  if (ruleOf('object')?.prepare === undefined) {
    for (const module of program.modules) for (const rule of module.rules) liftObjectValue(rule);
  }
  compile(program);
});
