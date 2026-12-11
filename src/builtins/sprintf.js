import { operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { format } from './sprintf/format.js';

function sprintf([pattern, args]) {
  operandOf('sprintf', 1, pattern, 'string');
  operandOf('sprintf', 2, args, 'array');
  return format(pattern, args);
}

defineBuiltin('sprintf', { fn: sprintf });
