import { treeNodeAt, writtenKey } from '../../compiler/modules.js';
import { catalogueEntry } from '../../core/catalogue.js';
import { refPathText } from '../../core/text.js';

export const scalarValue = (term) => term.kind === 'Scalar' ? term.value : undefined;
export const shadowedCallables = new WeakSet();

export function callKey(target) {
  if (target.kind === 'builtin') return target.name;
  return JSON.stringify(target.path.map(writtenKey));
}

export function callName(target) {
  if (target.kind === 'builtin') return target.name;
  return refPathText(target.path);
}

export function callableOf(term, tree) {
  if (shadowedCallables.has(term)) return undefined;
  if (term?.kind === 'Var') return callableOf({ kind: 'Ref', text: term.text, head: term, path: [] }, tree);
  if (term?.kind !== 'Ref' || term.head.kind !== 'Var') return undefined;
  const path = term.path.map(scalarValue);
  if (term.head.name === 'data') {
    if (path.includes(undefined)) return undefined;
    const rules = treeNodeAt(tree, path)?.rules;
    if (rules?.kind !== 'function') return undefined;
    const rule = rules.rules[0] ?? rules.default;
    return { target: { kind: 'function', path }, ref: term, arity: rule.args.length, rules };
  }

  if (!path.every((part) => typeof part === 'string')) return undefined;
  const name = [term.head.name, ...path].join('.');
  const builtin = catalogueEntry(name);
  if (builtin !== undefined) {
    return { target: { kind: 'builtin', name }, ref: term, arity: builtin.arity, decl: builtin.decl };
  }
}
