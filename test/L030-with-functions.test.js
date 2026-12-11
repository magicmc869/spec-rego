import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

const sample = "package sample\nf(x) := x\ng(x) := [f(x), h(x), input]\nh(x) := \"real\"";
const input = '{"value":7}';

// Canonical expectations recorded with OPA v1.23.0.
const cases = [
  {
    name: "arguments see sibling mocks while a substitute sees the original functions",
    query: "data.sample.f(data.sample.h(0)) with data.sample.f as data.sample.g with data.sample.h as 9 with input as {\"overlaid\":8}",
    modules: [sample],
    result: "[{\"expressions\":[{\"text\":\"data.sample.f(data.sample.h(0)) with data.sample.f as data.sample.g with data.sample.h as 9 with input as {\\\"overlaid\\\":8}\",\"value\":[9,\"real\",{\"overlaid\":8}]}]}]",
  },
  {
    name: "self replacement calls the original function",
    query: "data.sample.f(1) with data.sample.f as 9 with data.sample.f as data.sample.f",
    modules: [sample],
    result: "[{\"expressions\":[{\"text\":\"data.sample.f(1) with data.sample.f as 9 with data.sample.f as data.sample.f\",\"value\":1}]}]",
  },
  {
    name: "a replacement value is computed in the surrounding scope",
    query: "data.sample.f(1) with data.sample.f as data.sample.h(0) with data.sample.h as 9",
    modules: [sample],
    result: "[{\"expressions\":[{\"text\":\"data.sample.f(1) with data.sample.f as data.sample.h(0) with data.sample.h as 9\",\"value\":\"real\"}]}]",
  },
  {
    name: "enumerated call arguments are still evaluated for constant mocks",
    query: "data.sample.f(input[i], out) with data.sample.f as null",
    modules: [sample],
    input: "[1,2]",
    result: "[{\"bindings\":{\"i\":0,\"out\":null},\"expressions\":[{\"text\":\"data.sample.f(input[i], out) with data.sample.f as null\",\"value\":true}]},{\"bindings\":{\"i\":1,\"out\":null},\"expressions\":[{\"text\":\"data.sample.f(input[i], out) with data.sample.f as null\",\"value\":true}]}]",
  },
  {
    name: "undefined call arguments make the call undefined",
    query: "data.sample.f(input.missing) with data.sample.f as 9",
    modules: [sample],
    result: "[]",
  },
  {
    name: "an undefined substitute never falls back to the original",
    query: "data.sample.f(1) with data.sample.f as data.sample.partial",
    modules: [sample + "\npartial(2) := 1"],
    result: "[]",
  },
  {
    name: "the outer scope resumes when the substitute returns",
    query: "a := [data.sample.f(2), data.sample.h(3)] with data.sample.f as data.sample.g with data.sample.h as 9; b := data.sample.h(3)",
    modules: [sample],
    result: "[{\"bindings\":{\"a\":[[2,\"real\",{\"value\":7}],9],\"b\":\"real\"},\"expressions\":[{\"text\":\"a := [data.sample.f(2), data.sample.h(3)] with data.sample.f as data.sample.g with data.sample.h as 9\",\"value\":true},{\"text\":\"b := data.sample.h(3)\",\"value\":true}]}]",
  },
  {
    name: "a nested modifier can mock an original function inside a substitute",
    query: "data.sample.f(1) with data.sample.f as data.sample.inner",
    modules: [sample + "\ninner(x) := y if { y := f(x) with f as 6 }"],
    result: "[{\"expressions\":[{\"text\":\"data.sample.f(1) with data.sample.f as data.sample.inner\",\"value\":6}]}]",
  },
  {
    name: "output terms are matched in the caller scope",
    query: "data.sample.f(1, data.sample.h(0)) with data.sample.f as data.sample.f with data.sample.h as 1",
    modules: [sample],
    result: "[{\"expressions\":[{\"text\":\"data.sample.f(1, data.sample.h(0)) with data.sample.f as data.sample.f with data.sample.h as 1\",\"value\":true}]}]",
  },
  {
    name: "a bound output constrains competing definitions of the replacement",
    query: "data.sample.f(1, 2) with data.sample.f as data.sample.mock",
    modules: [sample + "\nmock(1) := 1\nmock(1) := 2"],
    result: '[{"expressions":[{"text":"data.sample.f(1, 2) with data.sample.f as data.sample.mock","value":true}]}]',
  },
  {
    name: "a mock inside a function result receives its inherited output constraint",
    query: "data.sample.outer(1, 9) with data.sample.f as data.sample.mock",
    modules: [sample + "\nouter(x) := f(x)\nmock(1) := 8\nmock(1) := 9"],
    result: '[{"expressions":[{"text":"data.sample.outer(1, 9) with data.sample.f as data.sample.mock","value":true}]}]',
  },
  {
    name: "default and else rules remain available to replacement calls",
    query: "[data.sample.f(1), data.sample.f(2), data.sample.f(3)] with data.sample.f as data.sample.mock",
    modules: [sample + "\ndefault mock(_) := 9\nmock(x) := 5 if { x = 1 } else := 6 if { x = 2 }"],
    result: "[{\"expressions\":[{\"text\":\"[data.sample.f(1), data.sample.f(2), data.sample.f(3)] with data.sample.f as data.sample.mock\",\"value\":[5,6,9]}]}]",
  },
  {
    name: "substitute conflicts preserve qualified names and source positions",
    query: "data.sample.f(1) with data.sample.f as data.sample.mock",
    modules: [sample + "\nmock(x) := 1", "package sample\n\nmock(x) := 2"],
    error: {"code":"eval_conflict_error","message":"function data.sample.mock produced conflicting values for the same inputs:\n  1 at module-0.rego:5\n  2 at module-1.rego:3"},
  },
  {
    name: "strict errors retain the name of the replacement builtin",
    query: "plus(10, input) with plus as div",
    input: "0",
    strict: true,
    error: {"code":"eval_builtin_error","message":"div: divide by zero"},
  },
  {
    name: "a divide by zero in the replacement is undefined by default",
    query: "plus(10, input) with plus as div",
    input: "0",
    result: "[]",
  },
  {
    name: "infix calls are intercepted through the builtin catalogue",
    query: "(1 == 1) with equal as false",
    result: "[{\"expressions\":[{\"text\":\"(1 == 1) with equal as false\",\"value\":false}]}]",
  },
  {
    name: "a constant replacement bypasses runtime validation of original builtin operands",
    query: "plus(input, 1) with plus as 9",
    input: "true",
    strict: true,
    result: "[{\"expressions\":[{\"text\":\"plus(input, 1) with plus as 9\",\"value\":9}]}]",
  },
  {
    name: "a set argument must have a compatible type for every member",
    query: "data.sample.f({1, \"x\"}) with data.sample.f as 9",
    modules: ["package sample\nf({1}) := 1"],
    error: {"code":"rego_type_error","message":"data.sample.f: invalid argument(s)"},
  },
  {
    name: "function names inside replacement values are not first-class values",
    query: "data.sample.f(1) with data.sample.f as {\"key\":data.sample.g}",
    modules: [sample],
    error: {"code":"rego_type_error","message":"function data.sample.g used as reference, not called"},
  },
  {
    name: "a statically invalid original operand still raises a type error",
    query: "plus(true, 1) with plus as 9",
    error: {"code":"rego_type_error","message":"plus: invalid argument(s)"},
  },
  {
    name: "builtin mocks can replace other builtins without chaining",
    query: "plus(10, 2) with plus as minus with minus as 100",
    result: "[{\"expressions\":[{\"text\":\"plus(10, 2) with plus as minus with minus as 100\",\"value\":8}]}]",
  },
  {
    name: "a replacement builtin is checked by argument type and arity",
    query: "true with plus as contains",
    error: {"code":"rego_type_error","message":"plus: arity mismatch"},
  },
  {
    name: "function head patterns contribute to signature validation",
    query: "true with data.sample.f_str as data.sample.f_num",
    modules: [sample + "\nf_str(\"a\") := 2\nf_num(1) := 3"],
    error: {"code":"rego_type_error","message":"data.sample.f_str: arity mismatch"},
  },
  {
    name: "function names in signature errors use resolved paths",
    query: "true",
    modules: [sample + "\ntwo(x, y) := [x, y]\np if { true with f as two }"],
    error: {"code":"rego_type_error","message":"data.sample.f: arity mismatch"},
  },
  {
    name: "arity is checked on an overridden call",
    query: "data.sample.f() with data.sample.f as 9",
    modules: [sample],
    error: {"code":"rego_type_error","message":"data.sample.f: arity mismatch"},
  },
  {
    name: "relation builtins cannot be override targets",
    query: "true with walk as 3",
    error: {"code":"rego_compile_error","message":"with keyword replacing built-in function: target must not be a relation"},
  },
  {
    name: "unification cannot be an override target",
    query: "true with eq as 3",
    error: {"code":"rego_compile_error","message":"with keyword replacing built-in function: replacement of \"eq\" invalid"},
  },
  {
    name: "internal builtins cannot be override targets",
    query: "true with internal.member_2 as false",
    error: {"code":"rego_compile_error","message":"with keyword replacing built-in function: replacement of internal function \"internal.member_2\" invalid"},
  },
  {
    name: "module-local builtin aliases still resolve to functions",
    query: "data.client.answer",
    modules: ["package provider\nf(x) := x\ng(x) := 7", "package client\nimport data.provider.f as target\nimport data.provider.g as substitute\nanswer := a if { a := target(1) with target as substitute }"],
    result: "[{\"expressions\":[{\"text\":\"data.client.answer\",\"value\":7}]}]",
  },
  {
    name: "a false constant drives negation",
    query: "not data.sample.f(1) with data.sample.f as false",
    modules: [sample],
    result: "[{\"expressions\":[{\"text\":\"not data.sample.f(1) with data.sample.f as false\",\"value\":true}]}]",
  },
  {
    name: "an uncalled equality builtin used as replacement reports the runtime error",
    query: "plus(1, 1) with plus as eq",
    error: {"code":"eval_internal_error","message":"unsupported built-in: eq"},
  },
  {
    name: "literal documents can supply a function replacement value",
    query: "data.sample.f(1) with data.sample.f as data.sample.repl",
    modules: [sample + "\nrepl := null"],
    result: "[{\"expressions\":[{\"text\":\"data.sample.f(1) with data.sample.f as data.sample.repl\",\"value\":null}]}]",
  },
  {
    name: "a locally bound variable can have a built-in name",
    query: "count := 8; data.sample.f(1) with data.sample.f as count",
    modules: [sample],
    result: "[{\"bindings\":{\"count\":8},\"expressions\":[{\"text\":\"count := 8\",\"value\":true},{\"text\":\"data.sample.f(1) with data.sample.f as count\",\"value\":8}]}]",
  },
  {
    name: "a variable named after a builtin is exempt from its arity check",
    query: "count := 8; plus(1, 2) with plus as count",
    result: '[{"bindings":{"count":8},"expressions":[{"text":"count := 8","value":true},{"text":"plus(1, 2) with plus as count","value":8}]}]',
  },
  {
    name: "function overrides compose with scoped data values",
    query: "data.sample.f(1) with data.sample.f as data.sample.from_data with data.cfg as {\"value\":9}",
    modules: [sample + "\nfrom_data(_) := data.cfg"],
    result: "[{\"expressions\":[{\"text\":\"data.sample.f(1) with data.sample.f as data.sample.from_data with data.cfg as {\\\"value\\\":9}\",\"value\":{\"value\":9}}]}]",
  },
];

for (const { name, error, result, ...args } of cases) {
  test(name, () => {
    const run = () => rego({ input, ...args });
    if (error !== undefined) assert.throws(run, error);
    else assert.equal(run(), result);
  });
}
