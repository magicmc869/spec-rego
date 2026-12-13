import { KEYWORDS } from '../../core/syntax.js';
import { textOf } from '../../core/text.js';
import { arrayOf, objectOf, setOf } from '../../core/value.js';

export const scalar = (value) => ({ kind: 'Scalar', value });

export function constant(term) {
  if (term.kind === 'Scalar') return term.value;
  if (term.kind === 'ObjectTerm') {
    const entries = term.entries.map((pair) => pair.map(constant));
    return entries.some((pair) => pair.includes(undefined)) ? undefined : objectOf(entries);
  }
  if (term.kind === 'SetTerm' || term.kind === 'ArrayTerm') {
    const items = term.items.map(constant);
    if (items.includes(undefined)) return undefined;
    return term.kind === 'SetTerm' ? setOf(items) : arrayOf(items);
  }
  return undefined;
}

export const rootOf = (ref) => ref.head.kind === 'Var' ? ref.head.name : undefined;

export function iterationRef({ key, domain }) {
  const index = key ?? { kind: 'Var', name: '_', text: '_' };
  return domain.kind === 'Ref'
    ? { ...domain, path: [...domain.path, index] }
    : { kind: 'Ref', head: domain, path: [index] };
}

export function* children(node) {
  switch (node.kind) {
    case 'Ref': yield node.head; yield* node.path; break;
    case 'Call':
      if (node.target?.kind === 'function') {
        yield { kind: 'Ref', head: { kind: 'Var', name: 'data' }, path: node.target.path.map(scalar) };
      } else {
        yield node.fn;
      }
      yield* node.args;
      break;
    case 'ArrayTerm':
    case 'SetTerm': yield* node.items; break;
    case 'ObjectTerm': yield* node.entries.flat(); break;
    case 'Template': yield* node.parts; break;
    case 'ArrayCompr':
    case 'SetCompr': yield node.term; yield* node.body; break;
    case 'ObjectCompr': yield node.key; yield node.value; yield* node.body; break;
    case 'Expr': yield node.term; break;
    case 'SomeIn': yield node.value; yield iterationRef(node); break;
    case 'Every': yield node.key; yield node.value; yield node.domain; yield* (node.body ?? []); break;
    case 'And':
    case 'Or': yield* node.left; yield* node.right; break;
  }
  for (const { target, value } of node.with ?? []) {
    yield target;
    yield value;
  }
}

export function walk(nodes, visit) {
  for (const node of nodes) {
    if (node == null || typeof node === 'string') continue;
    visit(node);
    walk(children(node), visit);
  }
}

export function refText(root, path, names) {
  let text = root;
  for (const part of path) {
    const name = part.kind === 'Scalar' ? part.value : undefined;
    text += typeof name === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !KEYWORDS.includes(name)
      ? `.${name}` : `[${termText(part, names)}]`;
  }
  return text;
}

export function termText(term, names) {
  const name = names?.get(term);
  if (name !== undefined) return name;
  const value = constant(term);
  if (value !== undefined) return textOf(value);
  const render = (part) => termText(part, names);
  switch (term.kind) {
    case 'Var': return term.sourceName ?? term.text ?? term.name;
    case 'Ref': return refText(render(term.head), term.path, names);
    case 'ArrayTerm': return `[${term.items.map(render).join(', ')}]`;
    case 'SetTerm': return `{${term.items.map(render).join(', ')}}`;
    case 'ObjectTerm': return `{${term.entries.map((pair) => pair.map(render).join(': ')).join(', ')}}`;
    default: return term.text;
  }
}
