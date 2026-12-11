import { builtinError } from '../../core/operands.js';
import { textOf } from '../../core/text.js';
import {
  arrayOf, equal, isArray, isNumber, isObject, isScalar, isSet, isString, keyOf, objectOf, setOf, typeName,
} from '../../core/value.js';

export const patchError = (message) => builtinError('json.patch', message);

// OPA's index parser accepts up to 19 characters after the optional sign,
// including a decimal point and any trailing zeroes.
function arrayIndex(key, length) {
  if (key === '-') return BigInt(length);
  const stringKey = isString(key);
  if (!stringKey && !isNumber(key)) throw patchError('invalid type for indexing');
  const raw = stringKey ? key : key.text;
  const invalid = stringKey ? 'invalid string for indexing' : 'invalid number type for indexing';
  const match = /^([+-]?)([0-9]*)(\.0*)?$/.exec(raw);
  if (match === null) throw patchError(invalid);
  const [, sign, digits, fraction = ''] = match;
  const size = digits.length + fraction.length;
  if (size === 0 || size > 19) throw patchError(invalid);
  const index = BigInt(sign + (digits || '0'));
  if (index < -(2n ** 63n) || index >= 2n ** 63n) throw patchError(invalid);
  if (stringKey && raw !== '0' && raw.startsWith('0')) {
    throw patchError('leading zeros are not allowed in JSON paths');
  }
  return index;
}

function scalarError(value, key) {
  const type = typeName(value);
  const goType = type[0].toUpperCase() + type.slice(1);
  const target = key === undefined ? '' : ` for path ${textOf(key)}`;
  return patchError(`expected composite type${target}, found value: ${textOf(value)} (type: ast.${goType})`);
}

// Each call owns its edits. The initial value at a node supplies untouched
// children and the term displayed by OPA when a path is missing.
export class Edit {
  constructor(value) {
    this.reset(value);
  }

  reset(value) {
    this.base = value;
    this.items = isArray(value) ? [...value] : null;
    this.changes = null;
  }

  change(key, child) {
    this.changes ??= new Map();
    this.changes.set(keyOf(key), { key, child });
    return child;
  }

  collapseSet(key) {
    // Composite members are addressed by their current rendered value.
    if (isSet(this.base) && !isScalar(key)) this.reset(this.render());
  }

  original(key) {
    if (isObject(this.base)) return this.base.get(key);
    return this.base.has(key) ? key : undefined;
  }

  arrayChild(key) {
    const index = arrayIndex(key, this.items.length);
    const slot = Number(index);
    const item = this.items[slot];
    if (item instanceof Edit) return item;
    // OPA unfolds a previously untouched slot using the original array index.
    const original = this.base[slot];
    if (original === undefined) {
      throw patchError(`path ${index} does not exist in array term ${textOf(this.base)}`);
    }
    if (item === undefined) throw patchError('index for array delete out of bounds');
    const child = new Edit(original);
    this.items[slot] = child;
    return child;
  }

  keyedChild(key) {
    this.collapseSet(key);
    const entry = this.changes?.get(keyOf(key));
    if (entry !== undefined) {
      if (entry.child.base === undefined) {
        throw patchError(`cannot unfold the already deleted ${entry.child.deletedType} node for key ${textOf(key)}`);
      }
      return entry.child;
    }
    const original = this.original(key);
    if (original !== undefined) return this.change(key, new Edit(original));
    const kind = typeName(this.base);
    const segment = kind === 'set' && isString(key) ? key : textOf(key);
    throw patchError(`path ${segment} does not exist in ${kind} term ${textOf(this.base)}`);
  }

  at(path, end = path.length) {
    let node = this;
    for (let i = 0; i < end; i += 1) {
      const key = path[i];
      if (node.base === undefined) throw patchError('nil value encountered where composite value was expected');
      if (node.items !== null) node = node.arrayChild(key);
      else if (isObject(node.base) || isSet(node.base)) node = node.keyedChild(key);
      else throw scalarError(node.base, key);
    }
    return node;
  }

  insert(key, value) {
    if (this.base === undefined) throw patchError('deleted node encountered during insert operation');
    if (this.items !== null) {
      const index = arrayIndex(key, this.items.length);
      if (index < 0n || index > BigInt(this.items.length)) {
        throw patchError('index for array insertion out of bounds');
      }
      this.items.splice(Number(index), 0, new Edit(value));
      return;
    }
    if (isSet(this.base) && !equal(key, value)) {
      throw patchError(`set key ${textOf(key)} does not equal value to be inserted ${textOf(value)}`);
    }
    if (isObject(this.base) || isSet(this.base)) {
      this.collapseSet(key);
      this.change(key, new Edit(value));
    } else throw scalarError(this.base);
  }

  delete(key) {
    if (this.base === undefined) throw patchError('deleted node encountered during delete operation');
    if (this.items !== null) {
      const index = arrayIndex(key, this.items.length);
      if (index < 0n || index >= BigInt(this.items.length)) throw patchError('index for array delete out of bounds');
      this.items.splice(Number(index), 1);
      return;
    }
    if (!isObject(this.base) && !isSet(this.base)) throw scalarError(this.base);
    this.collapseSet(key);
    const entry = this.changes?.get(keyOf(key));
    if (entry?.child.deletedType !== undefined) {
      throw patchError(`cannot delete the already deleted ${entry.child.deletedType} node for key ${textOf(key)}`);
    }
    const value = entry === undefined ? this.original(key) : entry.child.base;
    if (value === undefined) throw patchError(`cannot delete child key ${textOf(key)} that does not exist`);
    const deleted = new Edit(undefined);
    deleted.deletedType = isScalar(value) ? 'scalar' : 'composite';
    this.change(key, deleted);
  }

  add(path, value) {
    if (value === undefined) throw patchError('cannot insert nil value into EditTree');
    if (path.length === 0) this.reset(value);
    else this.at(path, path.length - 1).insert(path.at(-1), value);
  }

  remove(path) {
    if (path.length === 0) {
      if (this.base === undefined) throw patchError('deleted node encountered during delete operation');
      this.reset(undefined);
    } else this.at(path, path.length - 1).delete(path.at(-1));
  }

  render() {
    const edits = [this];
    // Collect parents before children, then rebuild the changed nodes in reverse.
    for (let i = 0; i < edits.length; i += 1) {
      const { items, changes } = edits[i];
      if (items !== null) {
        for (const item of items) {
          if (item instanceof Edit) edits.push(item);
        }
      } else if (changes !== null) {
        for (const { child } of changes.values()) {
          if (child.base !== undefined) edits.push(child);
        }
      }
    }
    const rendered = new WeakMap();
    for (let i = edits.length - 1; i >= 0; i -= 1) {
      const node = edits[i];
      rendered.set(node, node.assemble(rendered));
    }
    return rendered.get(this);
  }

  assemble(rendered) {
    if (this.items !== null) {
      return arrayOf(this.items.map((item) => item instanceof Edit ? rendered.get(item) : item));
    }
    if (this.changes === null) return this.base;
    if (isObject(this.base)) {
      const pairs = this.base.entries().filter(([key]) => !this.changes.has(keyOf(key)));
      for (const { key, child } of this.changes.values()) {
        if (child.base !== undefined) pairs.push([key, rendered.get(child)]);
      }
      return objectOf(pairs);
    }
    const values = [];
    for (const { child } of this.changes.values()) {
      if (child.base !== undefined) values.push(rendered.get(child));
    }
    for (const item of this.base) {
      if (!this.changes.has(keyOf(item))) values.push(item);
    }
    return setOf(values);
  }
}
