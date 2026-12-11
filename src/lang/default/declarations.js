import { CODES, RegoError } from '../../core/errors.js';
import { compareStrings, keyOf, typeName } from '../../core/value.js';

const argumentTypes = {
  ArrayTerm: 'array',
  ObjectTerm: 'object',
  SetTerm: 'set',
  ArrayCompr: 'arraycomprehension',
  ObjectCompr: 'objectcomprehension',
  SetCompr: 'setcomprehension',
  Ref: 'ref',
  Call: 'call',
  Template: 'template string',
};

function argumentType(arg) {
  if (arg.kind === 'Scalar') return typeName(arg.value);
  if (arg.kind === 'Var') return arg.name === 'input' || arg.name === 'data' ? 'ref' : null;
  return argumentTypes[arg.kind];
}

function checkArguments(args, errors) {
  const names = new Set();
  for (const arg of args) {
    const type = argumentType(arg);
    let issue;
    if (type !== null) issue = `cannot contain ${type}`;
    else if (names.has(arg.name)) issue = `cannot be repeated ${arg.name}`;
    names.add(arg.name);
    if (issue !== undefined) errors.push({ code: CODES.parse, message: `illegal default rule (arguments ${issue})` });
  }
}

function emptyHeadKey(module, rule) {
  const segments = [...module.package.path, ...rule.ref.path];
  if (segments.some(({ kind }) => kind !== 'Scalar')) return undefined;
  return keyOf([...module.package.path.map(({ value }) => value), rule.ref.head.name,
    ...rule.ref.path.map(({ value }) => value)]);
}

export function extendDefaultDeclarations(compile) {
  return (program) => {
    const modules = program.modules.map((module, i) => ({ module, file: `module-${i}.rego` }));
    modules.sort((a, b) => compareStrings(a.file, b.file));
    const errors = [];
    const zeroArity = new Set();
    for (const { module } of modules) {
      for (const rule of module.rules) {
        if (!rule.default || rule.args === null) continue;
        checkArguments(rule.args, errors);
        if (rule.args.length === 0) zeroArity.add(emptyHeadKey(module, rule));
      }
    }
    if (errors.length > 0) throw new RegoError(errors);
    zeroArity.delete(undefined);
    if (zeroArity.size > 0) {
      for (const { module } of modules) {
        for (const rule of module.rules) {
          if (rule.args?.length !== 0 || !zeroArity.has(emptyHeadKey(module, rule))) continue;
          rule.args = null;
          rule.kind = 'complete';
        }
      }
    }
    compile(program);
  };
}
