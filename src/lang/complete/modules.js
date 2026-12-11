import { checkRefs } from '../../compiler/modules/refs.js';
import { CODES, RegoError } from '../../core/errors.js';
import { num, numberKey } from '../../core/number.js';
import { compareStrings, isNumber } from '../../core/value.js';

function checkChildren(children, numbers, nonStringHead) {
  return {
    size: nonStringHead ? 0 : children.size,
    get(key) {
      const exact = children.get(key);
      if (exact !== undefined || numbers.size === 0 || !key.startsWith('n:')) return exact;
      // Reference typing compares numbers by value. Evaluation still uses
      // their original spelling through the unmodified rule tree.
      return numbers.get(numberKey(num(key.slice(2))));
    },
  };
}

// G01's reference checker treats every namespace as string-keyed. Give that
// check a view that permits non-string segments where a complete head uses one.
function referenceView(node) {
  const children = new Map();
  const numbers = new Map();
  let complete = node.rules?.kind === 'complete';
  let nonStringHead = false;
  for (const [key, child] of node.children) {
    const view = referenceView(child);
    children.set(key, view);
    complete ||= view.complete;
    nonStringHead ||= view.complete && typeof child.key !== 'string';
    if (view.complete && isNumber(child.key)) numbers.set(numberKey(child.key), view);
  }
  return {
    rules: node.rules,
    complete,
    children: checkChildren(children, numbers, nonStringHead),
  };
}

function sameErrors(left, right) {
  return left.length === right.length && left.every(({ code, message }, i) =>
    code === right[i].code && message === right[i].message);
}

function recheckRefs(program, error) {
  const ordered = program.modules.map((module, i) => ({ module, file: `module-${i}.rego` }))
    .sort((a, b) => compareStrings(a.file, b.file)).map(({ module }) => module);
  const original = [];
  checkRefs(ordered, program.tree, program.query, original);
  if (!sameErrors(original, error.errors)) throw error;

  const corrected = [];
  checkRefs(ordered, referenceView(program.tree), program.query, corrected);
  if (corrected.length > 0) throw new RegoError(corrected);
}

export function extendModules(compile) {
  return function compileCompleteModules(program) {
    try {
      compile(program);
    } catch (error) {
      if (!(error instanceof RegoError) || program.tree === null ||
          !error.errors.some(({ code, message }) => code === CODES.type && message.startsWith('undefined ref: '))) {
        throw error;
      }
      recheckRefs(program, error);
    }
  };
}
