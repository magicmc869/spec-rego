// Intersection rules adapted from glob-intersection v0.2.0 by Yash Tewari.
// SPDX-License-Identifier: Apache-2.0. See docs/leaves/L078-regex-globs.md.

function matches(a, b) {
  // The upstream matcher considers a dot compatible even with an empty class.
  if (a.kind === 'dot' || b.kind === 'dot') return true;
  let i = 0;
  let j = 0;
  while (i < a.ranges.length && j < b.ranges.length) {
    const [startA, endA] = a.ranges[i];
    const [startB, endB] = b.ranges[j];
    if (endA < startB) i++;
    else if (endB < startA) j++;
    else return true;
  }
  return false;
}

function trim(left, right) {
  let start = 0;
  while (start < left.length && start < right.length && !left[start].flag && !right[start].flag) {
    if (!matches(left[start], right[start])) return null;
    start++;
  }
  start = Math.max(0, start - 1);

  let i = left.length;
  let j = right.length;
  while (i > start && j > start && !left[i - 1].flag && !right[j - 1].flag) {
    if (!matches(left[--i], right[--j])) return null;
  }
  // Leave one matched token at each boundary to preserve upstream behavior.
  const suffix = i < left.length ? 1 : 0;
  return [left.slice(start, i + suffix), right.slice(start, j + suffix)];
}

function addRepeat(pending, side, i, j, left, right) {
  const repeated = left[i];
  const after = left[i + 1];
  const other = right[j];
  if (!other) return !after;

  if (matches(repeated, other)) pending.push([side, i, j + 1, true]);
  if (after && matches(after, other)) pending.push([side, i + 1, j, false]);
  return false;
}

function addNormal(pending, side, i, j, a, b) {
  if (!a || !b) return !a && !b;
  if (!a.flag) {
    // Upstream puts the flagged side first and keeps that order for later
    // comparisons. When both sides are flagged, the first takes precedence.
    if (b.flag) pending.push([1 - side, j, i, false]);
    else if (matches(a, b)) pending.push([side, i + 1, j + 1, false]);
  } else if (a.flag === '*') {
    pending.push([side, i, j, true]);
  } else if (matches(a, b)) {
    // A plus consumes a compatible token before it can act like a star.
    if (b.flag) pending.push([side, i + 1, j, false]);
    pending.push([side, i, j + 1, true]);
  }
  return false;
}

export function intersect(first, second) {
  const trimmed = trim(first, second);
  if (!trimmed) return false;
  const orders = [trimmed, [trimmed[1], trimmed[0]]];
  const pending = [[0, 0, 0, false]];
  const visited = [new Set(), new Set()];
  while (pending.length > 0) {
    const [side, i, j, repeating] = pending.pop();
    const [left, right] = orders[side];
    // Include the active repetition in the key so both modes can visit a pair.
    const position = 2 * (i * (right.length + 1) + j) + Number(repeating);
    if (visited[side].has(position)) continue;
    visited[side].add(position);
    const matched = repeating
      ? addRepeat(pending, side, i, j, left, right)
      : addNormal(pending, side, i, j, left[i], right[j]);
    if (matched) return true;
  }
  return false;
}
