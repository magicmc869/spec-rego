import { catalogueEntry } from '../../core/catalogue.js';
import { ASSIGN, UNIFY } from '../../core/syntax.js';
import { keyOf } from '../../core/value.js';
import { groundValue } from './ground.js';
import { constrain, unify } from './patterns.js';
import { referenceType } from './refs.js';
import { callName, ruleSetAt } from './syntax.js';
import { ANY, BOOLEAN, STRING, arrayType, compatible, incomplete, keys, objectType, valueType, setType, union, values } from './types.js';

export class TypeScope {
  constructor(rules, parent, inRule = parent?.inRule ?? false) {
    this.rules = rules;
    this.inRule = inRule;
    this.vars = new Map(parent?.vars);
    this.aliases = new Map(parent?.aliases);
    this.errors = [];
  }

  error(message) {
    this.errors.push(message);
  }

  bind(term, type) {
    for (const name of this.aliases.get(term.name) ?? [term.name]) this.vars.set(name, type);
  }

  link(a, b) {
    const names = new Set([
      ...(this.aliases.get(a.name) ?? [a.name]),
      ...(this.aliases.get(b.name) ?? [b.name]),
    ]);
    for (const name of names) this.aliases.set(name, names);
  }

  type(term) {
    switch (term.kind) {
      case 'Scalar':
        return valueType(term.value);
      case 'Var':
        return this.vars.get(term.name);
      case 'Ref':
        return referenceType(this, term);
      case 'Call':
        return this.call(term);
      case 'ArrayTerm':
        return arrayType(term.items.map((item) => this.type(item)));
      case 'SetTerm':
        return setType(union(term.items.map((item) => this.type(item))));
      case 'ObjectTerm':
        return this.object(term);
      case 'ArrayCompr':
      case 'SetCompr':
      case 'ObjectCompr':
        return this.comprehension(term);
      case 'Template':
        term.parts.filter((part) => typeof part !== 'string').forEach((part) => this.type(part));
        return STRING;
      default:
        return ANY;
    }
  }

  object(term) {
    const fields = new Map();
    let dynamic = null;
    for (const [key, value] of term.entries) {
      const constant = groundValue(key);
      const fieldType = this.type(value);
      if (constant === undefined) dynamic = { key: this.type(key), value: fieldType };
      else fields.set(keyOf(constant), { key: constant, value: fieldType });
    }
    return objectType([...fields.values()], dynamic);
  }

  comprehension(term) {
    const inner = new TypeScope(this.rules, this);
    inner.checkBody(term.body);
    let type;
    if (term.kind === 'ObjectCompr') {
      type = objectType(null, { key: inner.type(term.key) ?? ANY, value: inner.type(term.value) ?? ANY });
    } else {
      const element = inner.type(term.term) ?? ANY;
      type = term.kind === 'ArrayCompr' ? arrayType(null, element) : setType(element);
    }
    this.errors.push(...inner.errors);
    return type;
  }

  declaration(call) {
    if (call.target?.kind === 'builtin') return catalogueEntry(call.target.name)?.decl;
    if (call.target?.kind === 'function') {
      const set = ruleSetAt(this.rules.tree, call.target.path);
      if (set) {
        const type = this.rules.typeFor(set);
        if (type.kind === 'function') return type;
      }
    }
    return undefined;
  }

  call(call) {
    const before = this.errors.length;
    const args = call.args.map((arg) => this.type(arg));
    if (before !== this.errors.length) return ANY;
    const name = callName(call);
    if (name === UNIFY || name === ASSIGN) {
      this.equality(call, args, name);
      return BOOLEAN;
    }
    if (name === 'internal.member_2' || name === 'internal.member_3') {
      this.membership(call, args, name === 'internal.member_3');
    }
    const decl = this.declaration(call);
    if (!decl) return ANY;
    const expected = [...decl.args, decl.result];
    for (const [i, arg] of call.args.entries()) {
      if ((!incomplete(args[i]) && !compatible(args[i], expected[i])) ||
          !this.constrainArgument(arg, args[i], expected[i])) {
        this.error(`${name}: invalid argument(s)`);
        break;
      }
    }
    return decl.result ?? ANY;
  }

  constrainArgument(term, actual, expected) {
    if (term.kind === 'Call' || term.kind === 'Ref' || term.kind.endsWith('Compr')) {
      return !actual || compatible(actual, expected);
    }
    return constrain(this, term, expected);
  }

  equality(call, args, name) {
    if (call.args.length !== 2) {
      this.error(`${name}: too many arguments`);
      return;
    }
    if (name === ASSIGN && call.args[0].kind === 'Var' && args[1]) {
      this.bind(call.args[0], args[1]);
    } else if (!unify(this, ...call.args, ...args, true)) {
      this.error('match error');
    }
  }

  membership(call, args, withKey) {
    const collection = args[withKey ? 2 : 1];
    const expect = withKey ? [keys(collection), values(collection)] : [values(collection)];
    if (expect.some((type, i) => type && !this.constrainArgument(call.args[i], args[i], type))) {
      this.error('match error');
    }
  }

  checkBody(body) {
    for (const literal of body) {
      for (const { value } of literal.with ?? []) this.type(value);
      this.checkLiteral(literal);
    }
    return this.errors;
  }

  checkLiteral(literal) {
    switch (literal.kind) {
      case 'Expr':
        this.type(literal.term);
        break;
      case 'SomeIn':
      case 'Every': {
        const domain = this.type(literal.domain);
        const inner = literal.kind === 'Every' ? new TypeScope(this.rules, this) : this;
        if (literal.key) constrain(inner, literal.key, keys(domain) ?? ANY);
        constrain(inner, literal.value, values(domain) ?? ANY);
        if (inner !== this) this.errors.push(...inner.checkBody(literal.body));
        break;
      }
      case 'And':
      case 'Or':
        this.checkBody(literal.left);
        this.checkBody(literal.right);
        break;
    }
  }
}
