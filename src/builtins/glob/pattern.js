import { builtinError } from '../../core/operands.js';

function utf8Width(rune) {
  const point = rune.codePointAt(0);
  if (point < 0x80) return 1;
  if (point < 0x800) return 2;
  return point < 0x10000 ? 3 : 4;
}

class PatternReader {
  constructor(pattern) {
    this.runes = [...pattern];
    this.index = 0;
    this.offset = 0;
  }

  peek(ahead = 0) {
    return this.runes[this.index + ahead];
  }

  read() {
    const rune = this.peek();
    if (rune !== undefined) {
      this.index += 1;
      this.offset += utf8Width(rune);
    }
    return rune;
  }

  fail(reason) {
    throw builtinError('glob.match', `glob: syntax error at ${this.offset}: ${reason}`);
  }

  escaped(reason) {
    const rune = this.read();
    if (rune === undefined) this.fail(reason);
    return rune;
  }

  characterClass() {
    const negated = this.peek() === '!';
    if (negated) this.read();
    if (this.peek(1) === '-') return this.range(negated);

    const members = new Set();
    while (this.peek() !== ']') {
      const rune = this.escaped('unexpected end of input');
      members.add(rune === '\\' ? this.escaped('unexpected end of input') : rune);
    }
    this.read();
    if (members.size === 0) this.fail('could not parse range');
    return (rune) => members.has(rune) !== negated;
  }

  range(negated) {
    const low = this.read().codePointAt(0);
    this.read(); // The hyphen.
    const high = this.escaped('unexpected end of input').codePointAt(0);
    // The lexer checks the closing bracket before the parser compares the bounds.
    if (this.escaped('unexpected end of input') !== ']') this.fail('expected close range character');
    if (high < low) this.fail('range hi character is less than lo');
    return (rune) => {
      const point = rune.codePointAt(0);
      return (point >= low && point <= high) !== negated;
    };
  }
}

// Compile a graph of rune transitions and epsilon transitions (those without a test).
// Each alternatives group has a shared exit and an independent entry per branch.
function compile(reader, delimiters) {
  const graph = [];
  const state = () => graph.push([]) - 1;
  const groups = [];
  const nonDelimiter = (rune) => !delimiters.has(rune);
  let current = state();

  for (let rune = reader.read(); rune !== undefined; rune = reader.read()) {
    if (rune === '{') {
      const group = { entry: current, exit: state() };
      groups.push(group);
      current = state();
      graph[group.entry].push({ to: current });
      continue;
    }
    const group = groups.at(-1);
    if (group && (rune === ',' || rune === '}')) {
      graph[current].push({ to: group.exit });
      if (rune === '}') {
        groups.pop();
        current = group.exit;
      } else {
        current = state();
        graph[group.entry].push({ to: current });
      }
      continue;
    }

    const next = state();
    if (rune === '*') {
      const unrestricted = reader.peek() === '*';
      if (unrestricted) reader.read();
      graph[current].push({ to: current, test: unrestricted ? () => true : nonDelimiter }, { to: next });
    } else {
      let test;
      if (rune === '?') test = nonDelimiter;
      else if (rune === '[') test = reader.characterClass();
      else {
        const literal = rune === '\\' ? reader.escaped('trailing backslash') : rune;
        test = (ch) => ch === literal;
      }
      graph[current].push({ to: next, test });
    }
    current = next;
  }

  if (groups.length > 0) reader.fail('unclosed `{`');
  return { graph, end: current };
}

export function matchGlob(pattern, delimiters, subject) {
  const { graph, end } = compile(new PatternReader(pattern), delimiters);
  let active = new Set([0]);
  for (const rune of subject) {
    const next = new Set();
    // Set iteration visits newly added states, closing over epsilon edges.
    for (const id of active) {
      for (const { to, test } of graph[id]) {
        if (test === undefined) active.add(to);
        else if (test(rune)) next.add(to);
      }
    }
    if (next.size === 0) return false;
    active = next;
  }

  for (const id of active) {
    if (id === end) return true;
    for (const { to, test } of graph[id]) {
      if (test === undefined) active.add(to);
    }
  }
  return false;
}
