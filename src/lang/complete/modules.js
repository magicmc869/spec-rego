import { checkRefs } from '../../compiler/modules/refs.js';
import { CODES, RegoError } from '../../core/errors.js';
import { num, numberKey } from '../../core/number.js';
import { compareStrings, isNumber } from '../../core/value.js';

function checkChildren(children, numbers, nonStringHead) {
  return {
    size: nonStringHead ? 0 : children.size,
    get(key) {
      const exact = children.get(key);
      if (exact?.rules || numbers.size === 0 || !key.startsWith('n:')) return exact;
      // Reference typing compares numbers by value. Evaluation still uses
      // their original spelling through the unmodified rule tree.
      const numeric = numbers.get(numberKey(num(key.slice(2))))?.view;
      return numeric?.complete ? numeric : exact;
    },
  };
}

function appendNode(groups, key, node) {
  const group = groups.get(key);
  if (group === undefined) groups.set(key, [node]);
  else group.push(node);
}

// G01's reference checker treats every namespace as string-keyed. Give that
// check a view that permits non-string segments where a complete head uses one.
function referenceView(nodes) {
  const children = new Map();
  const numbers = new Map();
  const childGroups = new Map();
  const numberGroups = new Map();
  const ruleSets = nodes.map((node) => node.rules).filter((rules) => rules !== null);
  const rules = ruleSets[0] ?? null;
  const completeRules = ruleSets.filter((set) => set.kind === 'complete');
  let complete = completeRules.length > 0;
  let nonStringHead = false;
  for (const node of nodes) {
    for (const [key, child] of node.children) {
      appendNode(childGroups, key, child);
      if (isNumber(child.key)) appendNode(numberGroups, numberKey(child.key), child);
    }
  }
  for (const [key, group] of numberGroups) {
    numbers.set(key, { size: group.length, view: referenceView(group) });
  }
  for (const [key, group] of childGroups) {
    const segment = group[0].key;
    const numericGroup = isNumber(segment) ? numbers.get(numberKey(segment)) : undefined;
    const useGroup = numericGroup !== undefined && (numericGroup.size === group.length ||
      numericGroup.view.complete && group.every((child) => child.rules === null));
    const view = useGroup ? numericGroup.view : referenceView(group);
    children.set(key, view);
    complete ||= view.complete;
    nonStringHead ||= view.complete && typeof segment !== 'string';
  }
  return {
    rules: completeRules.length > 1
      ? { ...completeRules[0], rules: completeRules.flatMap((set) => set.rules) }
      : rules,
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
  if (error !== undefined) {
    const original = [];
    checkRefs(ordered, program.tree, program.query, original);
    if (!sameErrors(original, error.errors)) throw error;
  }
  const corrected = [];
  checkRefs(ordered, referenceView([program.tree]), program.query, corrected);
  if (corrected.length > 0) throw new RegoError(corrected);
}

function hasNonStringCompleteHead(program) {
  return program.modules.some((module) => module.rules.some((rule) =>
    rule.kind === 'complete' && rule.ref.path.some((segment) =>
      segment.kind === 'Scalar' && typeof segment.value !== 'string')));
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
      return;
    }
    if (hasNonStringCompleteHead(program)) recheckRefs(program);
  };
}
