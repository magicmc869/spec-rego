// L023-in: Membership expressions and their boolean results.

import { CODES } from '../core/errors.js';
import { evaluate } from '../core/eval.js';
import { defineCall, defineSyntax } from '../core/registry.js';
import { INFIX } from '../core/syntax.js';
import { equal, isArray, isObject, isSet } from '../core/value.js';
import { emitResult, evalArgs } from '../eval/eval/builtins.js';
import { valueStep } from '../eval/eval/lookup.js';
import { makeBuiltinRef } from '../parser/expr.js';
import './in/partial-set-rules.js';

const MEMBER = 'internal.member_2';
const MEMBER_AT = 'internal.member_3';
const OPERAND_POWER = INFIX.in.power + 1;
const membershipEnds = new WeakMap();

function parseMember(p, name, args, prefix, operator) {
  const domain = p.parseTerm(OPERAND_POWER);
  const call = {
    kind: 'Call',
    text: prefix + p.text(operator),
    fn: makeBuiltinRef(name),
    args: [...args, domain],
    target: null,
    infix: 'in',
  };
  membershipEnds.set(call, p.mark().pos);
  return call;
}

function parseIn(p, left, operator) {
  if (operator.value === 'in') return parseMember(p, MEMBER, [left], left.text + ' ', operator);

  const mark = p.mark();
  // A membership expression can be the key only when parentheses enclose it.
  if (membershipEnds.get(left) === mark.pos - 1) return null;
  let value;
  try {
    value = p.parseTerm(OPERAND_POWER);
  } catch (err) {
    if (err.code !== CODES.parse) throw err;
    p.reset(mark);
    return null;
  }
  if (!p.accept('in')) {
    p.reset(mark);
    return null;
  }

  let call = parseMember(p, MEMBER_AT, [left, value], left.text, operator);
  while (p.at('in')) call = parseMember(p, MEMBER, [call], call.text + ' ', p.next());
  return call;
}

function member([value, domain]) {
  if (isArray(domain)) return domain.some((item) => equal(item, value));
  if (isObject(domain)) return domain.entries().some(([, item]) => equal(item, value));
  if (isSet(domain)) return domain.has(value);
  return false;
}

function memberAt([key, value, domain]) {
  if (isSet(domain)) return equal(key, value) && domain.has(value);
  const found = valueStep(domain, key);
  return found !== undefined && equal(found, value);
}

function evaluateMember(arity, test) {
  return function* (call, env, negated = false) {
    if (call.args.length < arity || call.args.length > arity + 1) return;
    const output = call.args[arity] ?? null;
    for (const [args, bound] of evalArgs(call.args.slice(0, arity), env)) {
      const result = test(args);
      if (!negated) {
        yield* emitResult(result, output, bound);
      } else if (output === null) {
        yield [!result, bound];
      } else {
        for (const [expected, next] of evaluate(output, bound)) yield [!equal(result, expected), next];
      }
    }
  };
}

defineSyntax('infix', 'in', parseIn);
defineCall(MEMBER, evaluateMember(2, member));
defineCall(MEMBER_AT, evaluateMember(3, memberAt));
