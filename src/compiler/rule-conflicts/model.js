// Compiler-only view of rule heads. OPA hoists non-scalar selectors before
// grouping rules, and duplicate defaults must remain visible to this stage.

import { KEYWORDS } from '../../core/syntax.js';
import { textOf } from '../../core/text.js';
import { compare, compareStrings, isNumber, keyOf } from '../../core/value.js';
import { tokenize } from '../../lexer/lexer.js';

const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;
const staticPart = (value) => ({ value });
const variablePart = (name, display = name) => ({ name, display });

function visitVariables(node, visit) {
  if (node === null || typeof node !== 'object' || node.kind === 'Scalar') return;
  if (node.kind === 'Var') visit(node);
  else Object.values(node).forEach((child) => visitVariables(child, visit));
}

function selectorNames(files) {
  const used = new Set();
  for (const { mod } of files) {
    visitVariables(mod.rules, (term) => used.add(term.sourceName ?? term.name));
  }

  let next = 0;
  return () => {
    let name;
    do {
      name = `__local${next++}__`;
    } while (used.has(name));
    return name;
  };
}

function headParts(rule, fresh) {
  return [staticPart(rule.ref.head.name), ...rule.ref.path.map((part) => {
    if (part.kind === 'Scalar') return staticPart(part.value);
    if (part.kind !== 'Var') return variablePart(fresh());
    const display = part.sourceName ?? (identifier.test(part.text) ? part.text : part.name);
    return variablePart(part.name, display);
  })];
}

function nodeOf(key) {
  return { key, children: new Map(), definitions: [], packages: [] };
}

function insert(root, path) {
  let node = root;
  for (const { value } of path) {
    const key = isNumber(value) ? `number:${value.text}` : keyOf(value);
    if (!node.children.has(key)) node.children.set(key, nodeOf(value));
    node = node.children.get(key);
  }
  return node;
}

function orderLocals({ rule, head }, fresh) {
  const names = new Map();
  const record = ({ name, sourceName }) => {
    if (sourceName !== undefined && sourceName !== name && !names.has(name)) names.set(name, fresh());
  };
  const declare = ({ name, text }) => {
    if (text !== '_' && !names.has(name)) names.set(name, fresh());
  };
  for (let branch = rule; branch != null; branch = branch.else) {
    visitVariables(branch.args, declare);
    for (const literal of branch.body) {
      // The credited parser keeps source names until the locals stage.
      if (literal.kind === 'Expr' && literal.term.infix === ':=') {
        visitVariables(literal.term.args[0], declare);
      } else if (literal.kind === 'Some') {
        visitVariables(literal.vars, declare);
      }
      visitVariables(literal, record);
    }
  }
  for (const part of head) {
    if (names.has(part.name)) part.name = names.get(part.name);
  }
}

export function conflictTree(modules) {
  const root = nodeOf(null);
  const files = modules.map((mod, index) => ({
    mod, name: `module-${index}.rego`, path: mod.package.path.map((part) => staticPart(part.value)),
  }));
  files.sort((a, b) => compareStrings(a.name, b.name));
  const fresh = selectorNames(files);
  // Selector temporaries are assigned in file order, before the compiler
  // visits packages. Build the tree with enclosing packages first.
  const definitionsByFile = files.map((file) => {
    const { mod, path } = file;
    const definitions = mod.rules.map((rule) => {
      const head = headParts(rule, fresh);
      const gap = head.findIndex((part) => part.name !== undefined);
      const ground = gap === -1;
      const ref = [...path, ...head];
      const multi = rule.kind === 'set' || (rule.kind === 'ref' && rule.key !== null && rule.value === null);
      // Hoisting also processes selectors in else branches in source order.
      for (let branch = rule.else; branch != null; branch = branch.else) headParts(branch, fresh);
      const prefix = ground ? ref : ref.slice(0, path.length + gap);
      return { file, rule, head, ref, ground, multi, prefix, arity: rule.args?.length ?? 0 };
    });
    return { file, definitions };
  });
  for (const { definitions } of definitionsByFile) {
    for (const definition of definitions) orderLocals(definition, fresh);
  }
  definitionsByFile.sort((a, b) => a.file.path.length - b.file.path.length);
  for (const { file, definitions } of definitionsByFile) {
    insert(root, file.path).packages.push(file);
    for (const definition of definitions) {
      insert(root, definition.prefix).definitions.push(definition);
    }
  }
  return root;
}

export function refText(head, parts) {
  let text = head;
  for (const part of parts) {
    const { value } = part;
    if (part.name !== undefined) text += `[${part.display}]`;
    else if (typeof value === 'string' && identifier.test(value) && !KEYWORDS.includes(value)) text += `.${value}`;
    else text += `[${textOf(value)}]`;
  }
  return text;
}

function compareParts(a, b) {
  if (a.name === undefined && b.name === undefined) return compare(a.value, b.value);
  if (a.name === undefined) return -1;
  if (b.name === undefined) return 1;
  return compareStrings(a.name, b.name);
}

export function compareRefs(a, b) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const order = compareParts(a[i], b[i]);
    if (order !== 0) return order;
  }
  return a.length - b.length;
}

export function orderedChildren(node) {
  return [...node.children.values()].sort((a, b) => compare(a.key, b.key));
}

function locate(file) {
  const { mod } = file;
  const { tokens } = tokenize(mod.text);
  const positions = new Map();
  let cursor = 0;
  let end = 0;
  let offset;
  for (const rule of mod.rules) {
    while (cursor < tokens.length && (tokens[cursor].start < end || !mod.text.startsWith(rule.text, tokens[cursor].start))) {
      cursor++;
    }
    const token = tokens[cursor];
    if (token === undefined) break;
    const line = rule.line ?? rule.location?.row ?? rule.location?.line;
    if (line !== undefined) offset ??= line - token.line;
    positions.set(rule, { line: line ?? token.line, col: token.col });
    end = token.start + rule.text.length;
  }
  if (offset !== undefined) {
    for (const [rule, position] of positions) {
      if (rule.line === undefined && rule.location == null) position.line += offset;
    }
  }
  const start = tokens[0];
  positions.set(null, { line: start.line + (offset ?? 0), col: start.col });
  return positions;
}

export function location(file, rule = null) {
  file.positions ??= locate(file);
  const position = file.positions.get(rule);
  return { file: file.name, line: position?.line ?? rule?.line ?? 1, col: position?.col ?? 1 };
}

export function locationText({ file, rule }) {
  return `${file.name}:${location(file, rule).line}`;
}
