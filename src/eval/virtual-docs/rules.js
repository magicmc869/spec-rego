import { Env } from '../../core/env.js';
import { first } from '../../core/eval.js';
import { defineNode, extendStage, ruleOf } from '../../core/registry.js';
import { ruleSetValue } from '../eval/rules.js';
import { refValue } from './ref-heads.js';

const adapters = new WeakMap();
const adapterKind = 'VirtualDocumentRuleValue';

function registeredValue(rules) {
  const handler = ruleOf(rules.kind);
  if (rules.kind === 'ref') return handler?.value ?? refValue;
  if (rules.kind !== 'complete') return handler?.value;
  if (!ruleOf('else')?.values && rules.rules.some((rule) => rule.else !== null)) return undefined;
  return handler?.value;
}

function adapter(rules, value) {
  const fallback = rules.kind === 'complete' && !ruleOf('default')?.value ? rules.default : null;
  const definitions = fallback === null ? rules : { ...rules, default: null };
  // Use the credited evaluator's dependency stack for reads made inside a rule.
  const term = { kind: adapterKind, definitions, value, fallback };
  return { kind: 'complete', path: rules.path, rules: [{ body: [], value: term, else: null }], default: null };
}

defineNode(adapterKind, function* ({ definitions, value, fallback }, env) {
  let result = value(definitions, env.ctx);
  if (result === undefined && fallback !== null) {
    result = fallback.value === null ? true : first(fallback.value, Env.of(env.ctx))?.[0];
  }
  if (result !== undefined) yield [result, env];
});

export function documentRuleValue(rules, ctx) {
  if (rules.kind === 'function') return undefined;
  if (!adapters.has(rules)) {
    const value = registeredValue(rules);
    adapters.set(rules, value === undefined ? rules : adapter(rules, value));
  }
  return ruleSetValue(adapters.get(rules), ctx);
}

extendStage('modules', (compile) => (program) => {
  // Lift partial heads before the credited compiler checks their variable bindings.
  const prepare = ruleOf('object')?.prepare;
  if (prepare !== undefined) {
    for (const module of program.modules) {
      for (const rule of module.rules) if (rule.kind === 'object') prepare(rule);
    }
  }
  compile(program);
});
