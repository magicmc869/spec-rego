import { collectBodyLocals, collectBoundNames } from '../../compiler/modules/resolve.js';
import { CODES, RegoError } from '../../core/errors.js';
import { evaluate } from '../../core/eval.js';
import { nodeOf } from '../../core/registry.js';
import { callableOf, shadowedCallables } from './callable.js';
import { checkFunctionModifiers, nodes } from './check.js';

function* modifiers({ modules, query }) {
  for (const node of nodes([...modules, ...query])) yield* node.with ?? [];
}

function markLocalName(term, locals, tree) {
  const callable = callableOf(term, tree);
  const head = term.kind === 'Ref' ? term.head.name : term.name;
  if (callable?.target.kind === 'builtin' && locals.has(head)) shadowedCallables.add(term);
}

function markLocalCallables(node, inherited, tree) {
  if (Array.isArray(node)) {
    for (const child of node) markLocalCallables(child, inherited, tree);
    return;
  }
  if (node?.kind === undefined || node.kind === 'Scalar') return;
  let locals = inherited;
  if (node.body) {
    locals = new Set(inherited);
    if (node.ref) for (const arg of node.args ?? []) collectBoundNames(arg, locals);
    if (node.kind === 'Every') {
      collectBoundNames(node.key, locals);
      collectBoundNames(node.value, locals);
    }
    collectBodyLocals(node.body, locals);
  }
  for (const { target, value } of node.with ?? []) {
    markLocalName(target, locals, tree);
    if (callableOf(target, tree)) markLocalName(value, locals, tree);
    markLocalCallables(value, locals, tree);
  }
  for (const [key, child] of Object.entries(node)) {
    if (key !== 'with') markLocalCallables(child, key === 'else' ? inherited : locals, tree);
  }
}

function markProgramLocals({ modules, query, tree }) {
  const queryLocals = new Set();
  collectBodyLocals(query, queryLocals);
  markLocalCallables(query, queryLocals, tree);
  markLocalCallables(modules, new Set(), tree);
}

function hideCallableValues(program) {
  let hidden = false;
  for (const modifier of modifiers(program)) {
    const { target, value } = modifier;
    if (callableOf(target, program.tree) && callableOf(value, program.tree)) {
      modifier.value = { kind: 'Scalar', value: true, text: value.text, callableValue: value };
      hidden = true;
    }
  }
  return hidden;
}

export function compileFunctionModifiers(compile) {
  return (program) => {
    try {
      compile(program);
    } catch (error) {
      // In a modifier, a bare callable denotes a replacement. The credited
      // module checks otherwise interpret it as an ordinary variable or ref.
      if (!(error instanceof RegoError) || program.tree === null ||
          !error.errors.some(({ code, message }) => code === CODES.unsafeVar ||
            message.endsWith('used as reference, not called'))) throw error;
      markProgramLocals(program);
      if (!hideCallableValues(program)) throw error;
      try {
        compile(program);
      } finally {
        for (const modifier of modifiers(program)) {
          if (modifier.value.callableValue) modifier.value = modifier.value.callableValue;
        }
      }
    }
    markProgramLocals(program);
    checkFunctionModifiers(program);
  };
}

export function lowerFunctionModifiers(prepareQuery) {
  return (program) => {
    for (const modifier of modifiers(program)) {
      const { value } = modifier;
      if (shadowedCallables.has(value)) {
        modifier.value = { kind: 'WithFunctionValue', text: value.text, term: value };
      }
    }
    const queryLiterals = new Set(program.query);
    for (const literal of [...nodes([...program.modules, ...program.query])]) {
      if (queryLiterals.has(literal) || !literal.with?.some(({ target }) => callableOf(target, program.tree))) continue;
      const inner = { ...literal };
      Object.assign(literal, { kind: 'WithFunctionBody', with: [], negated: false, literal: inner });
    }
    prepareQuery(program);
  };
}

export const evaluateWithFunctionBody = ({ literal }, env) => nodeOf('With')(literal, env);
export const evaluateWithFunctionValue = ({ term }, env) => evaluate(term, env);
