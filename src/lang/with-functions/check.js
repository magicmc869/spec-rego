// Modifier validation follows OPA v1.23.0's v1/ast/compile.go and check.go.
// Copyright The OPA Authors. Licensed under Apache-2.0 (see NOTICE.md).

import { CODES, regoError } from '../../core/errors.js';
import { compareStrings } from '../../core/value.js';
import { callableOf, callKey, callName, scalarValue, shadowedCallables } from './callable.js';
import { accepts, compatible, signature } from './types.js';

const FORBIDDEN = new Set(['eq', 'rego.metadata.chain', 'rego.metadata.rule']);

function checkBuiltinTarget({ name }) {
  if (name === undefined) return;
  const prefix = 'with keyword replacing built-in function: ';
  if (FORBIDDEN.has(name)) {
    throw regoError(CODES.compile, prefix + `replacement of "${name}" invalid`);
  }
  if (name.startsWith('internal.')) {
    throw regoError(CODES.compile, prefix + `replacement of internal function "${name}" invalid`);
  }
  if (name === 'walk') throw regoError(CODES.compile, prefix + 'target must not be a relation');
}

export function* nodes(node, visitReplacements = true) {
  if (Array.isArray(node)) {
    for (const item of node) yield* nodes(item, visitReplacements);
  } else if (node?.kind !== undefined) {
    yield node;
    for (const [key, child] of Object.entries(node)) {
      if (node.kind !== 'Call' || key !== 'fn') yield* nodes(child, visitReplacements);
    }
    if (visitReplacements) {
      for (const { value } of node.with ?? []) yield* nodes(value);
    }
  }
}

function checkCall(call, decl) {
  const name = callName(call.target);
  const want = [...decl.args, decl.result];
  if (call.args.length < decl.args.length || call.args.length > want.length) {
    throw regoError(CODES.type, `${name}: arity mismatch`);
  }
  if (call.args.some((arg, i) => !accepts(arg, want[i]))) {
    throw regoError(CODES.type, `${name}: invalid argument(s)`);
  }
}

function checkSignatures(target, replacement, decl) {
  if (replacement === undefined) return;
  const other = signature(replacement);
  if (decl.args.length !== other.args.length || !decl.args.every((arg, i) => compatible(arg, other.args[i]))) {
    throw regoError(CODES.type, `${callName(target)}: arity mismatch`);
  }
}

function checkValueReferences(value, tree) {
  for (const ref of nodes(value, false)) {
    if (ref.kind !== 'Ref' || ref.head.name !== 'data') continue;
    const path = ref.path.map(scalarValue);
    if (path.includes(undefined)) continue;
    for (let length = path.length; length > 0; length--) {
      if (callableOf({ ...ref, path: ref.path.slice(0, length) }, tree) !== undefined) {
        const name = callName({ kind: 'function', path });
        throw regoError(CODES.type, `function ${name} used as reference, not called`);
      }
    }
  }
}

function checkLiteral(literal, tree) {
  const declarations = new Map();
  for (const { target, value } of literal.with) {
    const callable = callableOf(target, tree);
    if (callable === undefined) continue;
    const decl = signature(callable);
    const replacement = callableOf(value, tree);
    if (replacement === undefined) checkValueReferences(value, tree);
    checkSignatures(callable.target, replacement, decl);
    declarations.set(callKey(callable.target), decl);
  }
  if (declarations.size === 0) return;

  for (const node of nodes(literal.term ?? literal.domain)) {
    if (node.kind !== 'Call' || node.target == null) continue;
    const decl = declarations.get(callKey(node.target));
    if (decl !== undefined) checkCall(node, decl);
  }
}

export function checkFunctionModifiers({ modules, query, tree }) {
  const order = [...modules.keys()].sort((a, b) => compareStrings(`module-${a}.rego`, `module-${b}.rego`));
  const moduleLiterals = order.flatMap((index) => [...nodes(modules[index])].filter((node) => node.with?.length));
  for (const literal of [...moduleLiterals, ...query]) {
    for (const { target } of literal.with) {
      if (shadowedCallables.has(target)) {
        throw regoError(CODES.type, 'with keyword target must reference existing input, data, or a function');
      }
      const callable = callableOf(target, tree);
      if (callable !== undefined) checkBuiltinTarget(callable.target);
    }
  }

  for (const literal of [...moduleLiterals, ...nodes(query)]) {
    if (literal.with?.length) checkLiteral(literal, tree);
  }
}
