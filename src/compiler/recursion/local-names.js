import { ASSIGN } from '../../core/syntax.js';
import { children, termText, walk } from './terms.js';

export const ruleHeadTerms = (rule) => [...(rule.args ?? []), ...rule.ref.path, rule.key, rule.value];

export function nameGenerator(rules) {
  const reserved = new Set();
  for (const rule of rules) {
    walk([rule.ref.head, ...ruleHeadTerms(rule), ...rule.body], (node) => {
      if (node.kind === 'Var') reserved.add(termText(node));
    });
  }
  let index = 0;
  return () => {
    let name;
    do name = `__local${index++}__`; while (reserved.has(name));
    return name;
  };
}

function countPattern(pattern, fresh) {
  const variables = new Set();
  walk(pattern, (node) => {
    if (node.kind === 'Var') variables.add(node.name);
  });
  variables.forEach(fresh);
}

function countDeclarations({ rule }, fresh) {
  countPattern(rule.args ?? [], fresh);
  walk([...rule.body, ...ruleHeadTerms(rule)], (node) => {
    if (node.kind === 'Some') countPattern(node.vars, fresh);
    if (node.kind === 'SomeIn' || node.kind === 'Every') {
      if (node.key === null) fresh();
      countPattern([node.key, node.value], fresh);
    }
    if (node.kind !== 'Expr' || node.term.kind !== 'Call') return;
    const { infix, target, args } = node.term;
    if (infix === ':=' || target?.name === ASSIGN) countPattern([args[0]], fresh);
  });
}

const indirect = new Set(['ArrayTerm', 'SetTerm', 'ObjectTerm', 'ArrayCompr', 'SetCompr', 'ObjectCompr']);

// Record names from the expression expansion that runs before OPA builds the
// dependency graph. The original AST still carries the dependency itself.
export function expressionNames(vertices, fresh) {
  for (const vertex of vertices) countDeclarations(vertex, fresh);
  const names = new WeakMap();
  function visit(node, literalCall = false) {
    if (node == null || typeof node === 'string') return;
    if (node.kind === 'Expr') {
      for (const { value } of node.with ?? []) visit(value);
      visit(node.term, true);
      return;
    }
    for (const child of children(node)) visit(child);
    if (node.kind === 'Ref' && indirect.has(node.head.kind)) names.set(node.head, fresh());
    if (node.kind === 'Call' && !literalCall) names.set(node, fresh());
  }
  for (const { rule } of vertices) {
    for (const part of [...(rule.args ?? []), rule.key, rule.value, ...rule.body]) visit(part);
  }
  return names;
}
