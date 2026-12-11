import { groundValue } from './ground.js';
import { TypeScope } from './scope.js';
import { ANY, BOOLEAN, mergeRuleTypes, objectType, setType, union } from './types.js';

function* ruleNodes(node) {
  if (node.rules) yield node.rules;
  for (const child of node.children.values()) yield* ruleNodes(child);
}

function nestedType(scope, path, type) {
  for (let i = path.length - 1; i >= 0; i--) {
    const key = groundValue(path[i]);
    type = key === undefined ? objectType(null, { key: scope.type(path[i]) ?? ANY, value: type }) :
      objectType([{ key, value: type }]);
  }
  return type;
}

function joinFunctions(types) {
  const signatures = types.filter((type) => type.kind === 'function');
  if (!signatures.length) return ANY;
  const args = signatures[0].args.map((_, index) => union(signatures.map((sig) => sig.args[index])));
  return { kind: 'function', args, result: union(signatures.map((sig) => sig.result)) };
}

function bindUnusedArgs(args, scope) {
  const bind = (arg) => {
    switch (arg.kind) {
      case 'Var':
        if (!scope.vars.has(arg.name)) scope.bind(arg, ANY);
        break;
      case 'ArrayTerm':
      case 'SetTerm':
        arg.items.forEach(bind);
        break;
      case 'ObjectTerm':
        arg.entries.flat().forEach(bind);
        break;
    }
  };
  args.forEach(bind);
}

export class RuleTypes {
  constructor(tree) {
    this.tree = tree;
    this.byRule = new Map();
    this.types = new Map();
    this.errors = new Map();
    for (const set of ruleNodes(tree)) {
      for (const rule of set.rules) this.byRule.set(rule, set);
      if (set.default) this.byRule.set(set.default, set);
    }
  }

  errorsFor(rule) {
    const set = this.byRule.get(rule);
    if (set) this.typeFor(set);
    else if (!this.errors.has(rule)) this.checkRule(rule);
    return this.errors.get(rule) ?? [];
  }

  typeFor(set) {
    if (this.types.has(set)) return this.types.get(set);
    // Recursion is diagnosed by its own stage. Leave a cyclic dependency unconstrained here.
    this.types.set(set, ANY);
    const definitions = set.default ? [...set.rules, set.default] : set.rules;
    const types = definitions.flatMap((rule) => this.checkRule(rule));
    const combined = set.kind === 'function' ? joinFunctions(types) : types.reduce(mergeRuleTypes, undefined);
    this.types.set(set, combined ?? ANY);
    return combined ?? ANY;
  }

  checkRule(rule) {
    const types = [];
    const errors = [];
    for (let branch = rule; branch; branch = branch.else) {
      const scope = new TypeScope(this, undefined, true);
      const bodyErrors = scope.checkBody(branch.body).splice(0);
      if (branch.args) bindUnusedArgs(branch.args, scope);
      const value = branch.value ? scope.type(branch.value) ?? ANY : BOOLEAN;
      if (branch.args) {
        types.push({ kind: 'function', args: branch.args.map((arg) => scope.type(arg) ?? ANY), result: value });
      } else {
        const result = branch.key && branch.kind !== 'object' ? setType(scope.type(branch.key) ?? ANY) : value;
        // G01 indexes the scalar prefix. Composite literal keys still live in the rule's result type.
        const prefixEnd = branch.ref.path.findIndex((part) => part.kind !== 'Scalar');
        const tail = prefixEnd === -1 ? [] : branch.ref.path.slice(prefixEnd);
        types.push(nestedType(scope, tail, result));
      }
      errors.push(...scope.errors, ...bodyErrors);
    }
    this.errors.set(rule, errors);
    return errors.length ? [ANY] : types;
  }
}
