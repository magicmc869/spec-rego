// Document replacement follows OPA v1.23.0's topdown/input.go.
// Copyright 2016 The OPA Authors. Licensed under Apache-2.0 (see NOTICE.md).

import { CODES, regoError } from '../../core/errors.js';
import { isObject, objectOf } from '../../core/value.js';

function insert(value, path, index, replacement) {
  if (index === path.length) return replacement;
  const key = path[index];
  const object = isObject(value) ? value : undefined;
  const child = insert(object?.get(key), path, index + 1, replacement);
  return objectOf([...(object ?? []), [key, child]]);
}

export function replace(value, path, replacement) {
  if (path.some((key) => typeof key !== 'string')) {
    throw regoError(CODES.evalConflict, 'bad document path');
  }
  return insert(value, path, 0, replacement);
}
