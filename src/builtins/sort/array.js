// Adapted from Go 1.27.4's slices/zsortanyfunc.go and slices/sort.go.
// Copyright 2022 The Go Authors. All rights reserved.
// Copyright 2009 The Go Authors.
//
// Redistribution and use in source and binary forms, with or without
// modification, are permitted provided that the following conditions are
// met:
//
//    * Redistributions of source code must retain the above copyright
// notice, this list of conditions and the following disclaimer.
//    * Redistributions in binary form must reproduce the above
// copyright notice, this list of conditions and the following disclaimer
// in the documentation and/or other materials provided with the
// distribution.
//    * Neither the name of Google LLC nor the names of its
// contributors may be used to endorse or promote products derived from
// this software without specific prior written permission.
//
// THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
// "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
// LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
// A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
// OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
// SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
// LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
// DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
// THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
// (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
// OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

import { compare } from '../../core/value.js';

const INSERTION_LIMIT = 12;
const NINTHER_THRESHOLD = 50;
const PARTIAL_INSERTION_THRESHOLD = 50;

function swap(items, left, right) {
  const value = items[left];
  items[left] = items[right];
  items[right] = value;
}

function insertionSort(items, start, end) {
  for (let index = start + 1; index < end; index += 1) {
    for (let pos = index; pos > start && compare(items[pos], items[pos - 1]) < 0; pos -= 1) {
      swap(items, pos, pos - 1);
    }
  }
}

function siftDown(items, start, root, length) {
  let child = 2 * root + 1;
  while (child < length) {
    if (child + 1 < length && compare(items[start + child], items[start + child + 1]) < 0) {
      child += 1;
    }
    if (compare(items[start + root], items[start + child]) >= 0) return;
    swap(items, start + root, start + child);
    root = child;
    child = 2 * root + 1;
  }
}

function heapSort(items, start, end) {
  const length = end - start;
  for (let root = Math.floor((length - 1) / 2); root >= 0; root -= 1) {
    siftDown(items, start, root, length);
  }
  for (let tail = length - 1; tail >= 0; tail -= 1) {
    swap(items, start, start + tail);
    siftDown(items, start, 0, tail);
  }
}

function partition(items, start, end, pivot, equalFirst) {
  swap(items, start, pivot);
  const value = items[start];
  const belongsOnLeft = equalFirst
    ? (item) => compare(value, item) >= 0
    : (item) => compare(item, value) < 0;
  let left = start + 1;
  let right = end - 1;
  let alreadyPartitioned = true;
  for (;;) {
    while (left <= right && belongsOnLeft(items[left])) left += 1;
    while (left <= right && !belongsOnLeft(items[right])) right -= 1;
    if (left > right) break;
    swap(items, left, right);
    alreadyPartitioned = false;
    left += 1;
    right -= 1;
  }
  // When the predecessor equals the pivot, the left partition contains only equal values.
  if (equalFirst) return { middle: left, alreadyPartitioned };
  swap(items, start, right);
  return { middle: right, alreadyPartitioned };
}

function partialInsertionSort(items, start, end) {
  let index = start + 1;
  for (let step = 0; step < 5; step += 1) {
    while (index < end && compare(items[index], items[index - 1]) >= 0) index += 1;
    if (index === end) return true;
    if (end - start < PARTIAL_INSERTION_THRESHOLD) return false;

    swap(items, index, index - 1);
    // Go scans left as far as index zero, even in a subrange.
    if (index - start >= 2) {
      for (let pos = index - 1; pos > 0 && compare(items[pos], items[pos - 1]) < 0; pos -= 1) {
        swap(items, pos, pos - 1);
      }
    }
    for (let pos = index + 1; pos < end && compare(items[pos], items[pos - 1]) < 0; pos += 1) {
      swap(items, pos, pos - 1);
    }
  }
  return false;
}

function bitLength(length) {
  return length === 0 ? 0 : 32 - Math.clz32(length);
}

function breakPatterns(items, start, length) {
  let state = BigInt(length);
  const mask = (1n << BigInt(bitLength(length))) - 1n;
  const center = start + Math.floor(length / 4) * 2;
  for (let index = center - 1; index <= center + 1; index += 1) {
    state = BigInt.asUintN(64, state ^ (state << 13n));
    state ^= state >> 7n;
    state = BigInt.asUintN(64, state ^ (state << 17n));
    let other = Number(state & mask);
    if (other >= length) other -= length;
    swap(items, index, start + other);
  }
}

function choosePivot(items, start, length) {
  let swaps = 0;
  function order(left, right) {
    if (compare(items[right], items[left]) >= 0) return [left, right];
    swaps += 1;
    return [right, left];
  }
  function median(first, middle, last) {
    [first, middle] = order(first, middle);
    [middle] = order(middle, last);
    return order(first, middle)[1];
  }

  const quarter = Math.floor(length / 4);
  let first = start + quarter;
  let middle = first + quarter;
  let last = middle + quarter;
  if (length >= NINTHER_THRESHOLD) {
    first = median(first - 1, first, first + 1);
    middle = median(middle - 1, middle, middle + 1);
    last = median(last - 1, last, last + 1);
  }
  const pivot = median(first, middle, last);
  return { pivot, increasing: swaps === 0, decreasing: swaps === 12 };
}

function reverseRange(items, start, end) {
  for (let left = start, right = end - 1; left < right; left += 1, right -= 1) {
    swap(items, left, right);
  }
}

function quickSort(items, start, end, limit) {
  let balanced = true;
  let partitioned = true;
  for (;;) {
    const length = end - start;
    if (length <= INSERTION_LIMIT) return insertionSort(items, start, end);
    if (limit === 0) return heapSort(items, start, end);
    if (!balanced) {
      breakPatterns(items, start, length);
      limit -= 1;
    }

    let { pivot, increasing, decreasing } = choosePivot(items, start, length);
    if (decreasing) {
      reverseRange(items, start, end);
      pivot = end - 1 - (pivot - start);
      increasing = true;
    }
    if (balanced && partitioned && increasing && partialInsertionSort(items, start, end)) return;

    if (start > 0 && compare(items[start - 1], items[pivot]) >= 0) {
      start = partition(items, start, end, pivot, true).middle;
      continue;
    }

    const { middle, alreadyPartitioned } = partition(items, start, end, pivot, false);
    partitioned = alreadyPartitioned;
    const leftLength = middle - start;
    const rightLength = end - middle;
    balanced = Math.min(leftLength, rightLength) >= Math.floor(length / 8);
    if (leftLength < rightLength) {
      quickSort(items, start, middle, limit);
      start = middle + 1;
    } else {
      quickSort(items, middle + 1, end, limit);
      end = middle;
    }
  }
}

// OPA uses Go's unstable sort. The order of equal numbers can affect their JSON spellings.
export function sortArray(input) {
  const items = [...input];
  quickSort(items, 0, items.length, bitLength(items.length));
  return items;
}
