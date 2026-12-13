import { catalogueEntry } from '../../core/catalogue.js';
import { toBigInt } from '../../core/number.js';
import { ASSIGN, UNIFY } from '../../core/syntax.js';
import { textOf } from '../../core/text.js';
import { equal, isNumber, isObject, isSet, typeName } from '../../core/value.js';
import { constant, iterationRef, refText, rootOf, scalar, termText, walk } from './terms.js';

const expansionLimit = 64;

function members(value) {
  if (Array.isArray(value) || isSet(value)) return [...value];
  if (isObject(value)) return value.entries().map(([, member]) => member);
  return undefined;
}

function lookup(value, key) {
  if (isObject(value)) return value.get(key);
  if (isSet(value)) return value.has(key) ? key : undefined;
  if (!Array.isArray(value) || !isNumber(key) || /e/i.test(key.text)) return undefined;
  const index = toBigInt(key);
  if (index !== null && index >= 0n && index < value.length) return value[Number(index)];
  return undefined;
}

function refValues(term, known) {
  let values = termValues(term.head, known);
  for (const part of term.path) {
    if (values === undefined) return undefined;
    const next = [];
    const key = constant(part);
    for (const value of values) {
      if (key === undefined) {
        const items = members(value);
        if (items === undefined || items.length + next.length > expansionLimit) return undefined;
        next.push(...items);
      } else {
        const item = lookup(value, key);
        if (item !== undefined) next.push(item);
      }
    }
    if (next.length > expansionLimit) return undefined;
    values = next;
  }
  return values;
}

function termValues(term, known) {
  if (term.kind === 'Var') return known.get(term.name);
  if (term.kind === 'Ref') return refValues(term, known);
  const value = constant(term);
  return value === undefined ? undefined : [value];
}

export function expand(path, known) {
  let paths = [path];
  for (const [i, term] of path.entries()) {
    if (constant(term) !== undefined) continue;
    const values = termValues(term, known);
    if (!values?.length || paths.length * values.length > expansionLimit) continue;
    paths = paths.flatMap((prefix) => values.map((value) => prefix.with(i, scalar(value))));
  }
  return paths;
}

function rememberBinding(args, { known, sources }) {
  let recorded = false;
  for (const i of [0, 1]) {
    const variable = args[i];
    const source = args[1 - i];
    if (variable.kind !== 'Var') continue;
    if (!sources.has(variable.name)) sources.set(variable.name, source);
    if (recorded) continue;
    const values = termValues(source, known);
    if (values !== undefined) {
      if (!known.has(variable.name)) known.set(variable.name, values);
      recorded = true;
    }
  }
}

export function remember(literal, bindings) {
  walk([literal], (node) => {
    if (node.kind === 'Var') bindings.bound.add(node.name);
  });
  if (literal.kind === 'SomeIn' && !literal.negated && !literal.with?.length) {
    if (literal.value.kind === 'Var') rememberBinding([literal.value, iterationRef(literal)], bindings);
    return;
  }
  const call = literal.term;
  if (literal.negated || literal.with?.length || call?.kind !== 'Call') return;
  const name = builtinName(call);
  if (call.args.length === 2 && (name === UNIFY || name === ASSIGN || ['=', ':='].includes(call.infix))) {
    rememberBinding(call.args, bindings);
    return;
  }
  const entry = name === undefined ? undefined : catalogueEntry(name);
  const output = call.args.at(-1);
  if (output?.kind === 'Var' && entry && entry.arity + 1 === call.args.length) {
    bindings.outputs.set(output.name, name);
  }
}

function builtinName(call) {
  return call.target?.kind === 'builtin' ? call.target.name : undefined;
}

export function newBindings(head) {
  const bound = new Set();
  walk(head, (node) => {
    if (node.kind === 'Var') bound.add(node.name);
  });
  return { bound, known: new Map(), sources: new Map(), outputs: new Map() };
}

function prefix(ref) {
  const i = ref.path.findIndex((part) => constant(part) === undefined);
  return refText(rootOf(ref), i === -1 ? ref.path : ref.path.slice(0, i));
}

function fromRef(ref, sources) {
  const root = rootOf(ref);
  if (root === 'data' || root === 'input') return { kind: root, text: prefix(ref) };
  if (ref.path.length !== 1 || constant(ref.path[0]) !== undefined) return undefined;
  let base = ref.head;
  const seen = new Set();
  while (base?.kind === 'Var') {
    if (seen.has(base.name)) return undefined;
    seen.add(base.name);
    base = sources.get(base.name);
  }
  if (base === undefined) return undefined;
  const value = constant(base);
  return members(value) === undefined ? undefined : { kind: 'collection', value };
}

export function origin(term, rule, { sources, outputs }) {
  if (term.kind === 'Ref' && rootOf(term) === 'data') return { kind: 'ruleRef' };
  if (term.kind === 'Call' && builtinName(term) !== undefined) return { kind: 'builtin', name: builtinName(term) };
  if (term.kind !== 'Var') return undefined;
  const seen = new Set();
  for (let name = term.name; !seen.has(name);) {
    seen.add(name);
    if (outputs.has(name)) return { kind: 'builtin', name: outputs.get(name) };
    const source = sources.get(name);
    if (source?.kind === 'Call' && builtinName(source) !== undefined) {
      return { kind: 'builtin', name: builtinName(source) };
    }
    if (source?.kind === 'Ref') {
      const refOrigin = fromRef(source, sources);
      if (refOrigin !== undefined) return refOrigin;
    }
    if (source?.kind !== 'Var') {
      const matches = (part) => part?.kind === 'Var' && part.name === name;
      if (rule.args?.some(matches)) return { kind: 'argument' };
      if (rule.ref.path.some(matches) || matches(rule.key)) return { kind: 'key' };
      break;
    }
    name = source.name;
  }
  return undefined;
}

function admits(type, kind) {
  if (type === undefined || type === null) return true;
  if (type.kind === 'any') return type.of.length === 0 || type.of.some((t) => admits(t, kind));
  return type.kind === kind;
}

export function originNote(source, value, term, rule) {
  if (source === undefined) return '';
  switch (source.kind) {
    case 'ruleRef': return "rule values aren't known at compile time";
    case 'input': return `${term} comes from ${source.text}`;
    case 'data': return `${term} comes from rule ${source.text}, whose value isn't known at compile time`;
    case 'argument': return `${term} is an argument of ${rule}`;
    case 'key': return `${term} is a key of ${rule}`;
    case 'collection': {
      const items = members(source.value);
      if (!items.some((item) => equal(item, value))) return undefined;
      const choices = items.length > 5 ? `${items.length} values` : textOf(source.value);
      return `${term} is one of ${choices}`;
    }
    case 'builtin': {
      const kind = typeName(value);
      if (['boolean', 'number', 'string', 'null'].includes(kind)
        && !admits(catalogueEntry(source.name)?.decl.result, kind)) return undefined;
      return `${term} is computed by ${source.name}`;
    }
  }
}

export function conditions(path, selected, target, rule, bindings, names) {
  const tests = new Map();
  for (let i = 0; i < Math.min(path.length, target.length); i++) {
    const wanted = target[i];
    const part = selected[i];
    if (wanted === undefined || constant(part) !== undefined) continue;
    if (part.kind === 'Var' && !bindings.bound.has(part.name)
      && selected.filter((item) => item.kind === 'Var' && item.name === part.name).length === 1) continue;
    const term = termText(path[i], names);
    const name = path[i].kind === 'Var' ? path[i].name : term;
    if (tests.has(name) && !equal(tests.get(name).value, wanted)) return null;
    tests.set(name, { term, value: wanted, source: origin(path[i], rule, bindings) });
  }
  return [...tests.values()];
}
