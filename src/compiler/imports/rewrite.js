import { ASSIGN } from '../../core/syntax.js';
import { referenceText } from './reference-text.js';

function hidePattern(term, aliases, argument = false) {
  switch (term?.kind) {
    case 'Var':
      aliases.delete(term.name);
      break;
    case 'ArrayTerm':
      term.items.forEach((item) => hidePattern(item, aliases, argument));
      break;
    case 'ObjectTerm':
      for (const [key, value] of term.entries) {
        if (!argument) hidePattern(key, aliases);
        hidePattern(value, aliases, argument);
      }
      break;
    case 'SetTerm':
      if (!argument) term.items.forEach((item) => hidePattern(item, aliases));
      break;
    case 'Ref':
      hidePattern(term.head, aliases, argument);
      term.path.forEach((part) => hidePattern(part, aliases, argument));
      break;
    case 'Call':
      if (!argument) {
        hidePattern(term.fn, aliases);
        term.args.forEach((arg) => hidePattern(arg, aliases));
      }
      break;
  }
}

function hideDeclarations(body, aliases) {
  for (const literal of body) {
    switch (literal.kind) {
      case 'Expr': {
        const { term } = literal;
        if (term.kind === 'Call' && term.fn.head.name === ASSIGN && term.fn.path.length === 0 && term.args.length === 2) {
          hidePattern(term.args[0], aliases);
        }
        break;
      }
      case 'Some':
        literal.vars.forEach((term) => hidePattern(term, aliases));
        break;
      case 'SomeIn':
        hidePattern(literal.key, aliases);
        hidePattern(literal.value, aliases);
        break;
      case 'Every':
        hideDeclarations(literal.body, aliases);
        break;
      case 'And':
      case 'Or':
        hideDeclarations(literal.left, aliases);
        hideDeclarations(literal.right, aliases);
        break;
    }
  }
}

function rewriteRef(term, aliases) {
  const path = term.path.map((part) => rewriteTerm(part, aliases));
  if (term.head.kind !== 'Var') return { ...term, head: rewriteTerm(term.head, aliases), path };
  const imported = aliases.get(term.head.name);
  if (imported === undefined) return { ...term, path };
  const expanded = { ...term, head: imported.head, path: [...imported.path, ...path] };
  return { ...expanded, text: referenceText(expanded) };
}

function rewriteCall(term, aliases) {
  const fn = rewriteRef(term.fn, aliases);
  const args = term.args.map((arg) => rewriteTerm(arg, aliases));
  // An imported operator name resolves as a regular call to the imported path.
  return { ...term, fn, args, infix: fn.head === term.fn.head ? term.infix : null };
}

function rewriteComprehension(term, aliases) {
  const visible = new Map(aliases);
  hideDeclarations(term.body, visible);
  const body = rewriteBody(term.body, visible);
  return term.kind === 'ObjectCompr'
    ? { ...term, body, key: rewriteTerm(term.key, visible), value: rewriteTerm(term.value, visible) }
    : { ...term, body, term: rewriteTerm(term.term, visible) };
}

function rewriteTerm(term, aliases) {
  switch (term?.kind) {
    case 'Var': {
      const imported = aliases.get(term.name);
      return imported === undefined ? term : { ...imported, text: referenceText(imported) };
    }
    case 'Ref':
      return rewriteRef(term, aliases);
    case 'Call':
      return rewriteCall(term, aliases);
    case 'ArrayTerm':
    case 'SetTerm':
      return { ...term, items: term.items.map((item) => rewriteTerm(item, aliases)) };
    case 'ObjectTerm':
      return { ...term, entries: term.entries.map((pair) => pair.map((part) => rewriteTerm(part, aliases))) };
    case 'ArrayCompr':
    case 'SetCompr':
    case 'ObjectCompr':
      return rewriteComprehension(term, aliases);
    case 'Template':
      return { ...term, parts: term.parts.map((part) => rewriteTerm(part, aliases)) };
    default:
      return term;
  }
}

function rewriteBody(body, aliases) {
  return body.map((literal) => {
    const withs = literal.with.map(({ target, value }) => ({
      target: rewriteRef(target, aliases), value: rewriteTerm(value, aliases),
    }));
    const result = { ...literal, with: withs };
    switch (literal.kind) {
      case 'Expr':
        return { ...result, term: rewriteTerm(literal.term, aliases) };
      case 'SomeIn':
        return { ...result, domain: rewriteTerm(literal.domain, aliases) };
      case 'Every': {
        const visible = new Map(aliases);
        hidePattern(literal.key, visible);
        hidePattern(literal.value, visible);
        return { ...result, domain: rewriteTerm(literal.domain, visible), body: rewriteBody(literal.body, visible) };
      }
      case 'And':
      case 'Or':
        return { ...result, left: rewriteBody(literal.left, aliases), right: rewriteBody(literal.right, aliases) };
      default:
        return result;
    }
  });
}

export function resolveRuleAliases(rule, aliases) {
  for (let branch = rule; branch !== null; branch = branch.else) {
    const visible = new Map(aliases);
    branch.args?.forEach((arg) => hidePattern(arg, visible, true));
    hideDeclarations(branch.body, visible);
    branch.ref = { ...branch.ref, path: branch.ref.path.map((part) => rewriteTerm(part, visible)) };
    branch.key = rewriteTerm(branch.key, visible);
    branch.value = rewriteTerm(branch.value, visible);
    branch.body = rewriteBody(branch.body, visible);
  }
}
