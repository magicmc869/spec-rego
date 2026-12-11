import { tokenize } from '../../lexer/lexer.js';
import { conflictError as completeConflict, MAX_CONFLICT_VALUES } from '../complete/conflict.js';
import { conflictError as functionConflict } from '../functions/conflict.js';

export { MAX_CONFLICT_VALUES };

function sourceLines(mod) {
  const lines = new Map();
  const { tokens } = tokenize(mod.text);
  let index = 0;
  for (const root of mod.rules) {
    while (index < tokens.length && !mod.text.startsWith(root.text, tokens[index].start)) index += 1;
    const start = tokens[index];
    if (start === undefined) break;
    // Module text starts at the package token, while root.line includes any
    // leading comments and whitespace from the original source.
    const lineOffset = root.line - start.line;
    for (let branch = root; branch !== null; branch = branch.else) {
      const token = tokens[index];
      if (token === undefined) break;
      lines.set(branch, token.line + lineOffset);
      const end = token.start + branch.text.length;
      while (index < tokens.length && tokens[index].start < end) index += 1;
    }
  }
  return lines;
}

export function conflictError(ruleSet, found, modules) {
  const byModule = new Map();
  const located = found.map(({ rule, value }) => {
    let line = rule.line;
    if (line === undefined) {
      if (!byModule.has(rule.module)) byModule.set(rule.module, sourceLines(modules[rule.module]));
      line = byModule.get(rule.module).get(rule);
    }
    return { rule: { module: rule.module, line }, value };
  });
  const format = ruleSet.kind === 'function' ? functionConflict : completeConflict;
  return format(ruleSet.path, located, modules);
}
