import { treeNodeAt } from '../../compiler/modules.js';
import { checkRefs } from '../../compiler/modules/refs.js';
import { Context, Env } from '../../core/env.js';
import { CODES, RegoError } from '../../core/errors.js';
import { first } from '../../core/eval.js';
import { isArray, isObject, isSet, typeName } from '../../core/value.js';
import { valueStep } from '../../eval/eval/lookup.js';
import { defaultTerm, isLiteral } from './value.js';

function* dataRefs(node) {
  if (!node || typeof node !== 'object') return;
  if (node.kind === 'Ref' && node.head.name === 'data') yield node;
  if (node.kind === 'Scalar') return;
  for (const [key, child] of Object.entries(node)) {
    if (key !== 'fn') yield* dataRefs(child);
  }
}

function children(value, key) {
  if (isSet(value)) {
    const items = value.values();
    return key === undefined ? items : items.filter((item) => typeName(item) === typeName(key));
  }
  if (key !== undefined) {
    const child = valueStep(value, key);
    return child === undefined ? [] : [child];
  }
  if (isArray(value)) return value;
  if (isObject(value)) return value.entries().map(([, child]) => child);
  return [];
}

function supportsPath(value, path, index) {
  if (value === undefined) return false;
  if (index === path.length) return true;
  const segment = path[index];
  const key = segment.kind === 'Scalar' ? segment.value : undefined;
  if (key === undefined && index === path.length - 1) return isArray(value) || isObject(value) || isSet(value);
  return children(value, key).some((child) => supportsPath(child, path, index + 1));
}

function supportedByDefault(ref, program, env) {
  const path = [];
  for (const [i, segment] of ref.path.entries()) {
    if (segment.kind !== 'Scalar' || i + 1 === ref.path.length) return false;
    path.push(segment.value);
    const rules = treeNodeAt(program.tree, path)?.rules;
    if (!rules) continue;
    const term = rules.default?.value;
    if (rules.kind !== 'complete' || !term || term.kind === 'Scalar' || !isLiteral(term)) return false;
    try {
      const value = first(defaultTerm(term, env), env)?.[0];
      return supportsPath(value, ref.path, i + 1);
    } catch (error) {
      if (!(error instanceof RegoError)) throw error;
      return false;
    }
  }
  return false;
}

function defaultRefErrors(program) {
  const env = Env.of(new Context({ program }));
  const errors = [];
  for (const ref of dataRefs([program.modules, program.query])) {
    if (!supportedByDefault(ref, program, env)) continue;
    // The G01 checker omits defaults when deciding whether a complete rule is
    // scalar. Ask it for this ref's diagnostic without checking its operands.
    const path = ref.path.map((seg) => (
      seg.kind === 'Scalar' || seg.kind === 'Var' ? seg : { kind: 'Index', text: seg.text }
    ));
    checkRefs([], program.tree, [{ kind: 'Expr', term: { ...ref, path } }], errors);
  }
  return new Set(errors.map(({ message }) => message));
}

const undefinedRef = ({ code, message }) => code === CODES.type && message.startsWith('undefined ref: ');

export function extendDefaultRefs(compile) {
  return (program) => {
    try {
      compile(program);
    } catch (error) {
      if (!(error instanceof RegoError) || program.tree === null || !error.errors.some(undefinedRef)) throw error;
      const supported = defaultRefErrors(program);
      const remaining = error.errors.filter((item) => !(undefinedRef(item) && supported.has(item.message)));
      if (remaining.length > 0) throw new RegoError(remaining);
    }
  };
}
