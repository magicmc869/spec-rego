import { FALLBACK_COMPREHENSION } from './comprehension.js';
import { CAPTURE, templateEquality } from './parse.js';

function lowerPattern(term, constraints) {
  if (term.kind === 'Template') {
    const parameter = { kind: 'Var', name: `_$template_arg_${constraints.length}`, text: '' };
    constraints.push({
      kind: 'Expr', term: templateEquality(parameter, term), negated: false, with: [], text: term.text,
    });
    return parameter;
  }
  if (term.kind === 'ArrayTerm') term.items = term.items.map((item) => lowerPattern(item, constraints));
  if (term.kind === 'ObjectTerm') {
    term.entries = term.entries.map(([key, value]) => [key, lowerPattern(value, constraints)]);
  }
  return term;
}

export function lowerTemplateHeads({ modules }) {
  for (const { rules } of modules) {
    for (const root of rules) {
      for (let rule = root; rule !== null; rule = rule.else) {
        if (rule.args === null) continue;
        // Function inputs bind fresh parameters, then the body supplies the template values.
        const constraints = [];
        rule.args = rule.args.map((term) => lowerPattern(term, constraints));
        rule.body.push(...constraints);
      }
    }
  }
}

function lowerKeyedIteration(literal) {
  if (literal.kind !== 'SomeIn' || literal.key === null) return literal;
  // Use ref enumeration to bind both parts of a pair, including object keys.
  const ref = { kind: 'Ref', head: literal.domain, path: [literal.key], text: literal.text };
  const term = templateEquality(literal.value, ref);
  term.target = { kind: 'builtin', name: term.fn.head.name };
  return { ...literal, kind: 'Expr', term };
}

function lowerTerms(node, insideCapture = false) {
  if (node === null || typeof node !== 'object' || node.kind === 'Scalar') return false;
  const capture = insideCapture || node[CAPTURE] === true;
  // Visit all branches, including siblings of an interpolation.
  let hasTemplate = node.kind === 'Template' || capture;
  for (const child of Object.values(node)) {
    if (lowerTerms(child, capture)) hasTemplate = true;
  }
  if (node[FALLBACK_COMPREHENSION]) {
    node.kind = 'TemplateComprehension';
    node.body = node.body.map(lowerKeyedIteration);
  }
  if (node.kind === 'Expr' && node.with.length > 1 && hasTemplate) {
    node.term = { kind: 'TemplateWith', term: node.term, modifiers: node.with };
    node.with = [];
  }
  return hasTemplate;
}

export function lowerTemplateTerms({ modules, query }) {
  lowerTerms(modules);
  lowerTerms(query);
}
