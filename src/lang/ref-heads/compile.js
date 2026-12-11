import { writtenKey } from '../../compiler/modules.js';
import { checkRefs } from '../../compiler/modules/refs.js';
import { CODES, RegoError } from '../../core/errors.js';
import { ruleOf } from '../../core/registry.js';
import { compareStrings } from '../../core/value.js';
import { liftHead, restoreHeadComputations } from './heads.js';
import { prepareTree } from './tree.js';

function rulePrefix(module, rule) {
  const keys = module.package.path.map(({ value }) => writtenKey(value));
  keys.push(writtenKey(rule.ref.head.name));
  for (const term of rule.ref.path) {
    if (term.kind !== 'Scalar') break;
    keys.push(writtenKey(term.value));
  }
  return JSON.stringify(keys);
}

function promoteObjectHeads(modules) {
  const prefixes = new Set();
  for (const module of modules) {
    for (const rule of module.rules) {
      if (rule.kind === 'ref') prefixes.add(rulePrefix(module, rule));
    }
  }
  for (const module of modules) {
    for (const rule of module.rules) {
      if (rule.kind === 'object' && prefixes.has(rulePrefix(module, rule))) {
        // The final segment already carries this key. A ref rule's separate
        // key field is reserved for a contains element.
        rule.kind = 'ref';
        rule.key = null;
      }
    }
  }
}

function checkView(node) {
  let hasRef = node.rules?.kind === 'ref';
  let hasNonStringPrefix = false;
  const children = new Map();
  for (const [id, child] of node.children) {
    const view = checkView(child);
    children.set(id, view);
    hasRef ||= view.hasRef;
    hasNonStringPrefix ||= view.hasRef && typeof child.key !== 'string';
  }
  // The credited checker assumes all namespace keys are strings. A ground
  // segment before a dynamic rule head may be any scalar.
  return { rules: node.rules, hasRef, children: {
    size: hasNonStringPrefix ? 0 : children.size,
    get: (key) => children.get(key),
  } };
}

function recheck(compile, program) {
  try {
    compile(program);
  } catch (error) {
    if (!(error instanceof RegoError) || program.tree === null ||
        !error.errors.some(({ code, message }) => code === CODES.type && message.startsWith('undefined ref: '))) {
      throw error;
    }
    const ordered = program.modules.map((module, i) => ({ module, name: `module-${i}.rego` }))
      .sort((a, b) => compareStrings(a.name, b.name)).map(({ module }) => module);
    const original = [];
    checkRefs(ordered, program.tree, program.query, original);
    const sameError = (a, b) => a.code === b.code && a.message === b.message;
    if (!error.errors.every((item) => original.some((entry) => sameError(item, entry)))) throw error;
    const corrected = [];
    checkRefs(ordered, checkView(program.tree), program.query, corrected);
    const remaining = error.errors.filter((item) => corrected.some((entry) => sameError(item, entry)));
    if (remaining.length > 0) throw new RegoError(remaining);
  }
}

export function compileRefHeads(compile) {
  return (program) => {
    promoteObjectHeads(program.modules);
    const rules = program.modules.flatMap((module) => module.rules);
    for (const rule of rules) {
      if (rule.kind === 'object') ruleOf('object')?.prepare?.(rule);
      if (rule.kind === 'ref') liftHead(rule);
    }
    recheck(compile, program);
    for (const rule of rules) restoreHeadComputations(rule);
    prepareTree(program);
  };
}
