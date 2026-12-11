import { contains, isWord } from './charset.js';

const ACCEPT = { kind: 'match' };

function split(first, second, lazy) {
  return { kind: 'split', first: lazy ? second : first, second: lazy ? first : second };
}

// Build from the continuation backwards. Branch order encodes both the order of
// alternatives and the preference for taking or skipping a repetition.
function compileRepeat({ child, min, max, lazy }, next) {
  let entry = next;
  let required = min;
  if (max === Infinity) {
    const loop = split(null, next, lazy);
    const body = compile(child, loop);
    if (lazy) loop.second = body;
    else loop.first = body;
    if (min > 0) {
      entry = body;
      required--;
    } else {
      // A nullable star needs an outer optional branch to preserve the first
      // empty iteration's captures when the loop revisits the same position.
      entry = child.nullable ? split(body, next, lazy) : loop;
    }
  } else {
    for (let i = min; i < max; i++) entry = split(compile(child, entry), next, lazy);
  }
  for (let i = 0; i < required; i++) entry = compile(child, entry);
  return entry;
}

function compile(node, next) {
  switch (node.kind) {
    case 'empty':
      return next;
    case 'rune':
      return { kind: 'rune', ranges: node.ranges, next };
    case 'assert':
      return { kind: 'assert', test: node.test, next };
    case 'capture': {
      const slot = node.group * 2;
      const end = { kind: 'save', slot: slot + 1, next };
      return { kind: 'save', slot, next: compile(node.child, end) };
    }
    case 'concat':
      return node.children.reduceRight((entry, child) => compile(child, entry), next);
    case 'alt':
      return node.children.reduceRight((entry, child) => {
        const branch = compile(child, next);
        return entry === null ? branch : split(branch, entry, false);
      }, null);
    case 'repeat':
      return compileRepeat(node, next);
  }
}

function assertion(test, previous, current) {
  switch (test) {
    case 'beginText':
      return previous === undefined;
    case 'endText':
      return current === undefined;
    case 'beginLine':
      return previous === undefined || previous === 10;
    case 'endLine':
      return current === undefined || current === 10;
    case 'word':
      return isWord(previous) !== isWord(current);
    case 'nonWord':
      return isWord(previous) === isWord(current);
  }
}

function save(slots, slot, position) {
  if (slots === null) return null;
  const copy = slots.slice();
  copy[slot] = position;
  return copy;
}

// Expand the epsilon edges in priority order. The first arrival at each
// instruction wins because the rest of execution depends only on the position.
function expand(thread, seen, ready, point) {
  const stack = [thread];
  while (stack.length > 0) {
    const { inst, slots } = stack.pop();
    if (seen.has(inst)) continue;
    seen.add(inst);
    switch (inst.kind) {
      case 'split':
        stack.push({ inst: inst.second, slots }, { inst: inst.first, slots });
        break;
      case 'save':
        stack.push({ inst: inst.next, slots: save(slots, inst.slot, point.pos) });
        break;
      case 'assert':
        if (assertion(inst.test, point.previous, point.current)) stack.push({ inst: inst.next, slots });
        break;
      default:
        ready.push({ inst, slots });
    }
  }
}

function isLowSurrogate(unit) {
  return unit >= 0xdc00 && unit <= 0xdfff;
}

function previousRune(text, pos) {
  const width = isLowSurrogate(text.charCodeAt(pos - 1)) ? 2 : 1;
  return text.codePointAt(pos - width);
}

function run(program, subject, from, capture) {
  const text = subject.toWellFormed();
  let pos = Math.max(0, Math.trunc(from) || 0);
  if (isLowSurrogate(text.charCodeAt(pos))) pos++;
  let previous = previousRune(text, pos);
  let pending = [];
  let match = null;
  while (pos <= text.length) {
    const current = text.codePointAt(pos);
    const point = { pos, previous, current };
    const seen = new Set();
    const ready = [];
    for (const thread of pending) expand(thread, seen, ready, point);
    if (match === null) expand({ inst: program, slots: capture ? [pos] : null }, seen, ready, point);
    pending = [];
    for (const { inst, slots } of ready) {
      if (inst === ACCEPT) {
        if (!capture) return true;
        match = save(slots, 1, pos);
        break;
      }
      if (current !== undefined && contains(inst.ranges, current)) pending.push({ inst: inst.next, slots });
    }
    // A candidate is final once every higher-priority thread has died.
    if (pending.length === 0 && match !== null) return match;
    previous = current;
    pos += current > 0xffff ? 2 : 1;
  }
  return match;
}

function formatMatch(names, text, slots) {
  if (slots === null) return null;
  const result = [];
  result.indices = [];
  result.index = slots[0];
  result.input = text;
  result.groups = names.some((name) => name !== null) ? Object.create(null) : undefined;
  result.indices.groups = result.groups ? Object.create(null) : undefined;
  for (const [i, name] of names.entries()) {
    const start = slots[i * 2];
    const end = slots[i * 2 + 1];
    const span = start === undefined ? undefined : [start, end];
    const value = span === undefined ? undefined : text.slice(start, end);
    result.push(value);
    result.indices.push(span);
    // Go's name lookup returns the first group with a given name.
    if (name !== null && !Object.hasOwn(result.groups, name)) {
      result.groups[name] = value;
      result.indices.groups[name] = span;
    }
  }
  return result;
}

export function compileProgram({ root, names }) {
  const program = compile(root, ACCEPT);
  return {
    exec(text, from = 0) {
      return formatMatch(names, text, run(program, text, from, true));
    },
    test(text) {
      return run(program, text, 0, false) === true;
    },
  };
}
