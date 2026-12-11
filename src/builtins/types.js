import { defineBuiltin } from '../core/registry.js';
import { isArray, isBoolean, isNumber, isObject, isSet, isString, typeName } from '../core/value.js';

defineBuiltin('is_array', { fn: ([value]) => isArray(value) });
defineBuiltin('is_boolean', { fn: ([value]) => isBoolean(value) });
defineBuiltin('is_null', { fn: ([value]) => value === null });
defineBuiltin('is_number', { fn: ([value]) => isNumber(value) });
defineBuiltin('is_object', { fn: ([value]) => isObject(value) });
defineBuiltin('is_set', { fn: ([value]) => isSet(value) });
defineBuiltin('is_string', { fn: ([value]) => isString(value) });
defineBuiltin('type_name', { fn: ([value]) => typeName(value) });
