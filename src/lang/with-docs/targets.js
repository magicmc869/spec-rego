import { treeNodeAt } from '../../compiler/modules.js';
import { checkRefs } from '../../compiler/modules/refs.js';
import { catalogueEntry } from '../../core/catalogue.js';
import { CODES, RegoError, regoError } from '../../core/errors.js';
import { toBigInt } from '../../core/number.js';
import { refPathText } from '../../core/text.js';
import { compareStrings, equal, isNumber } from '../../core/value.js';

function pathOf(ref) {
  return ref.path.map((term) => term.kind === 'Scalar' ? term.value : undefined);
}

function builtinName(root, path) {
  if (root === undefined || !path.every((key) => typeof key === 'string')) return undefined;
  return catalogueEntry([root, ...path].join('.'));
}

export function namesFunction(term, tree) {
  if (term.kind === 'Var') return builtinName(term.name, []) !== undefined;
  if (term.kind !== 'Ref') return false;
  const path = pathOf(term);
  if (term.head.name === 'data' && tree != null && !path.includes(undefined)) {
    return treeNodeAt(tree, path)?.rules?.kind === 'function';
  }
  return builtinName(term.head.name, path) !== undefined;
}

export function classifyTarget(target, tree) {
  const root = target.head.name;
  const path = pathOf(target);
  if (root === 'input') return { root, path };
  if (root === 'data') {
    if (path.length > 0 && tree != null && !path.includes(undefined) &&
        treeNodeAt(tree, path)?.rules?.kind === 'function') {
      return { root: 'function' };
    }
    return { root, path };
  }
  if (builtinName(root, path) !== undefined) return { root: 'function' };

  throw regoError(CODES.type, 'with keyword target must reference existing input, data, or a function');
}

function checkTarget(target, tree) {
  const { root, path } = classifyTarget(target, tree);
  if (root !== 'data') return;
  let node = tree;
  for (const key of path.slice(0, -1)) {
    if (node == null || key === undefined) return;
    node = treeNodeAt(node, [key]);
    if (node?.rules != null) {
      throw regoError(CODES.compile, 'with keyword cannot partially replace virtual document(s)');
    }
  }
}

function checkAst(node, tree, state) {
  if (Array.isArray(node)) {
    for (const child of node) checkAst(child, tree, state);
  } else if (node?.kind !== undefined) {
    for (const { target, value } of node.with ?? []) {
      checkTarget(target, tree);
      state.hasModifiers = true;
      checkAst(value, tree, state);
    }
    for (const [key, child] of Object.entries(node)) {
      if (key !== 'with') checkAst(child, tree, state);
    }
  }
}

function checkWithTargets(modules, query, tree) {
  const state = { hasModifiers: false };
  for (const module of modules) checkAst(module, tree, state);
  // OPA's query compiler checks the outer body, while its module compiler
  // visits bodies nested inside terms as well.
  for (const literal of query) {
    for (const { target } of literal.with) {
      checkTarget(target, tree);
      state.hasModifiers = true;
    }
  }
  return state.hasModifiers;
}

function arrayChild(items, key) {
  if (!isNumber(key) || /[eE]/.test(key.text)) return undefined;
  const index = toBigInt(key);
  return index !== null && index >= 0n && index < BigInt(items.length) ? items[Number(index)] : undefined;
}

function canRead(term, suffix, index) {
  if (term === undefined) return false;
  if (index === suffix.length) return true;
  const segment = suffix[index];
  if (term.kind === 'Scalar') return false;
  if (term.kind === 'ObjectTerm') {
    return term.entries.some(([key, child]) => {
      if (segment.kind === 'Scalar' && key.kind === 'Scalar' && !equal(segment.value, key.value)) return false;
      return canRead(child, suffix, index + 1);
    });
  }
  if (term.kind === 'ArrayTerm') {
    if (segment.kind === 'Scalar') return canRead(arrayChild(term.items, segment.value), suffix, index + 1);
    return term.items.some((child) => canRead(child, suffix, index + 1));
  }
  return true;
}

function coversRef(ref, replacements) {
  for (let i = replacements.length - 1; i >= 0; i--) {
    const { root, path, value } = replacements[i];
    if (root !== ref.head.name) continue;
    if (path.length > ref.path.length) continue;
    if (path.every((key, index) => ref.path[index].kind === 'Scalar' && ref.path[index].value === key)) {
      return canRead(value, ref.path, path.length);
    }
  }
  return false;
}

function withDocuments(modifiers, tree) {
  const entries = [];
  for (const { target, value } of modifiers) {
    if (target.head.name !== 'input' && target.head.name !== 'data') continue;
    const { root, path } = classifyTarget(target, tree);
    if (root !== 'function' && path.every((key) => typeof key === 'string')) entries.push({ root, path, value });
  }
  return entries;
}

function startsWith(path, prefix) {
  return path.length >= prefix.length && prefix.every((key, index) => path[index] === key);
}

function hasPartialObject(prefix, root, replacements) {
  for (const entry of replacements) {
    if (entry.root === root && startsWith(prefix, entry.path)) return false;
  }
  return replacements.some(({ root: doc, path }) => doc === root && startsWith(path, prefix));
}

function checkRefShape(ref, replacements, tree, errors) {
  const root = ref.head.name;
  if (root !== 'data' && root !== 'input') return;
  const path = pathOf(ref);
  if (path.includes(undefined)) return;
  const index = path.findIndex((key) => typeof key !== 'string');
  if (index < 0 || !hasPartialObject(path.slice(0, index), root, replacements)) return;
  if (root === 'data' && treeNodeAt(tree, path.slice(0, index + 1)) !== undefined) return;
  const text = root + refPathText(path).slice('data'.length);
  errors.push({ code: CODES.type, message: `undefined ref: ${text}` });
}

// The credited ref checker reads the original rule's type. For that check
// alone, hide refs that a replacement can satisfy. Its replacement terms
// still get checked against the enclosing scope.
function refCheckAst(node, replacements, tree, shapeErrors) {
  if (Array.isArray(node)) return node.map((child) => refCheckAst(child, replacements, tree, shapeErrors));
  if (node?.kind === undefined) return node;

  const modifiers = node.with ?? [];
  const active = modifiers.length > 0 ? [...replacements, ...withDocuments(modifiers, tree)] : replacements;
  const view = { ...node };
  for (const [key, child] of Object.entries(node)) {
    if (key !== 'with') view[key] = refCheckAst(child, active, tree, shapeErrors);
  }
  if (node.with !== undefined) {
    view.with = modifiers.map(({ target, value }) => ({
      target, value: refCheckAst(value, replacements, tree, shapeErrors),
    }));
  }
  if (node.kind === 'Ref' && active.length > 0) {
    checkRefShape(node, active, tree, shapeErrors);
    if (node.head.name === 'data' && coversRef(node, active)) view.head = { ...view.head, name: '$with' };
  }
  return view;
}

function matchesRefErrors(error, modules, query, tree) {
  if (!(error instanceof RegoError) || tree === null) return false;
  if (!error.errors.some(({ code, message }) => code === CODES.type && message.startsWith('undefined ref: '))) return false;
  const original = [];
  checkRefs(modules, tree, query, original);
  return original.length === error.errors.length && original.every(({ code, message }, i) =>
    error.errors[i].code === code && error.errors[i].message === message);
}

export function extendWithChecks(compile) {
  return function compileWithChecks(program) {
    let refError;
    try {
      compile(program);
    } catch (error) {
      refError = error;
    }
    const { modules, query, tree } = program;
    const ordered = modules.map((module, index) => ({ module, file: `module-${index}.rego` }))
      .sort((a, b) => compareStrings(a.file, b.file)).map(({ module }) => module);
    if (refError !== undefined && !matchesRefErrors(refError, ordered, query, tree)) throw refError;
    const hasModifiers = checkWithTargets(ordered, query, tree);
    if (!hasModifiers && refError === undefined) return;
    const errors = [];
    const checkedModules = refCheckAst(ordered, [], tree, errors);
    const checkedQuery = refCheckAst(query, [], tree, errors);
    if (refError !== undefined) {
      const refs = [];
      checkRefs(checkedModules, tree, checkedQuery, refs);
      errors.push(...refs.filter(({ message }) => !errors.some((error) => error.message === message)));
    }
    if (errors.length > 0) throw new RegoError(errors);
  };
}
