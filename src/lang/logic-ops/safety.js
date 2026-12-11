import { checkUnsafe } from '../../compiler/modules/safety.js';
import { compileErrors } from '../../core/errors.js';

export const implicitNegation = Symbol('implicit negation');

export function isLogic(node) {
  return node.kind === 'And' || node.kind === 'Or';
}

function visibleLiterals(body) {
  return body.map((literal) => isLogic(literal) ? { kind: 'Some', with: literal.with } : literal);
}

function checkVisible(head, body, tree) {
  const errors = [];
  checkUnsafe([{ rules: [{ ...head, body }] }], tree, [], errors);
  if (errors.length > 0) {
    const error = errors[0];
    error.message = error.message.replace(/^var _\$\d+ is unsafe$/, 'var _ is unsafe');
    throw compileErrors(errors);
  }
}

function checkComprehensions(node, head, visible, tree) {
  if (node === null || typeof node !== 'object' || node.kind === 'Scalar') return;
  if (node.kind === 'ArrayCompr' || node.kind === 'SetCompr' || node.kind === 'ObjectCompr') {
    checkScope(node.body, { ...head, key: node.key, value: node.value ?? node.term }, visible, tree);
    return;
  }
  for (const child of Object.values(node)) checkComprehensions(child, head, visible, tree);
}

function checkScope(body, head, outer, tree, operand = false) {
  const visible = [...outer, ...visibleLiterals(body)];
  // The credited check passes bindings between And/Or bodies. Check each
  // operand with its own bindings and the declarations of the enclosing body.
  if (operand || body.some(isLogic)) checkVisible(head, visible, tree);
  const nestedHead = { ref: { path: [] }, key: null, value: null, args: head.args, else: null };
  checkComprehensions(head.key, nestedHead, visible, tree);
  checkComprehensions(head.value, nestedHead, visible, tree);
  for (const literal of body) {
    checkComprehensions(literal.with, nestedHead, visible, tree);
    if (literal[implicitNegation]) {
      const [positive] = literal.left;
      checkScope([{ ...positive, negated: true }], nestedHead, visible, tree, true);
    } else if (isLogic(literal)) {
      checkScope(literal.left, nestedHead, visible, tree, true);
      if (literal.right.length > 0) checkScope(literal.right, nestedHead, visible, tree, true);
    } else if (literal.kind === 'Every') {
      const args = [...(head.args ?? []), literal.key, literal.value];
      checkScope(literal.body, { ...nestedHead, args }, visible, tree);
    } else {
      checkComprehensions(literal.term ?? literal.domain, nestedHead, visible, tree);
    }
  }
}

export function checkLogicSafety(modules, tree) {
  for (const { rules } of modules) {
    for (const rule of rules) {
      for (let branch = rule; branch !== null; branch = branch.else) {
        checkScope(branch.body, { ...branch, else: null }, [], tree);
      }
    }
  }
}
