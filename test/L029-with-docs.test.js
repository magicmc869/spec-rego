import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

// Canonical expectations recorded with OPA v1.23.0.
const cases = [
  {
    name: "replacement values see the original documents",
    args: {
      query: "input with input.a as data.old with input.b as input.a with data.old as 42",
      input: "{\"a\":7,\"keep\":true}",
      data: "{\"old\":3}",
    },
    expected: {"r":"[{\"expressions\":[{\"text\":\"input with input.a as data.old with input.b as input.a with data.old as 42\",\"value\":{\"a\":3,\"b\":7,\"keep\":true}}]}]"},
  },
  {
    name: "replacement values see the surrounding modifier scope",
    args: {
      query: "data.test.p with input as {\"original\":3} with data.cfg as {\"pair\":4}",
      modules: ["package test\np := x if { x := [input, data.cfg] with input.add as data.cfg.pair with data.cfg.add as input.original }"],
    },
    expected: {"r":"[{\"expressions\":[{\"text\":\"data.test.p with input as {\\\"original\\\":3} with data.cfg as {\\\"pair\\\":4}\",\"value\":[{\"add\":4,\"original\":3},{\"add\":3,\"pair\":4}]}]}]"},
  },
  {
    name: "virtual rule caches are scoped to each modifier and restored",
    args: {
      query: "a := data.test.p; b := data.test.p with data.cfg.x as 2; c := data.test.p with data.cfg.x as 3; d := data.test.p",
      data: "{\"cfg\":{\"x\":1}}",
      modules: ["package test\np := data.cfg.x"],
    },
    expected: {"r":"[{\"bindings\":{\"a\":1,\"b\":2,\"c\":3,\"d\":1},\"expressions\":[{\"text\":\"a := data.test.p\",\"value\":true},{\"text\":\"b := data.test.p with data.cfg.x as 2\",\"value\":true},{\"text\":\"c := data.test.p with data.cfg.x as 3\",\"value\":true},{\"text\":\"d := data.test.p\",\"value\":true}]}]"},
  },
  {
    name: "cache scope survives an inner input-only modifier",
    args: {
      query: "data.test.p with data.cfg.value as 7",
      modules: ["package test\np := v if { v := data.test.q with input.marker as 3 }\nq := [data.cfg.value, input.marker]"],
    },
    expected: {"r":"[{\"expressions\":[{\"text\":\"data.test.p with data.cfg.value as 7\",\"value\":[7,3]}]}]"},
  },
  {
    name: "base and virtual documents are merged under an input modifier",
    args: {
      query: "data.test with input as {\"override\":3}",
      data: "{\"test\":{\"base\":1}}",
      modules: ["package test\nvirtual := input.override"],
    },
    expected: {"r":"[{\"expressions\":[{\"text\":\"data.test with input as {\\\"override\\\":3}\",\"value\":{\"base\":1,\"virtual\":3}}]}]"},
  },
  {
    name: "data path replacement masks descendants on a direct read",
    args: {
      query: "[data.cfg, data.cfg.item] with data.cfg.item as {\"new\":2}",
      data: "{\"cfg\":{\"item\":{\"old\":1}}}",
    },
    expected: {"r":"[{\"expressions\":[{\"text\":\"[data.cfg, data.cfg.item] with data.cfg.item as {\\\"new\\\":2}\",\"value\":[{\"item\":{\"new\":2,\"old\":1}},{\"new\":2}]}]}]"},
  },
  {
    name: "masked descendants stay undefined for explicit references",
    args: {
      query: "data.cfg.item.old with data.cfg.item as {\"new\":2}",
      data: "{\"cfg\":{\"item\":{\"old\":1}}}",
    },
    expected: {"r":"[]"},
  },
  {
    name: "numeric base indices and numeric replacement keys use their own lookup rules",
    args: {
      query: "[data.cfg.base[\"01\"], data.cfg.base[1.0], data.cfg.replacement[1], data.cfg.replacement[\"1\"]] with data.cfg.replacement as {1: 8, \"1\": 9}",
      data: "{\"cfg\":{\"base\":[4,5]}}",
    },
    expected: {"r":"[{\"expressions\":[{\"text\":\"[data.cfg.base[\\\"01\\\"], data.cfg.base[1.0], data.cfg.replacement[1], data.cfg.replacement[\\\"1\\\"]] with data.cfg.replacement as {1: 8, \\\"1\\\": 9}\",\"value\":[5,5,8,9]}]}]"},
  },
  {
    name: "replacement arrays use Rego indices",
    args: {
      query: "data.cfg.list[\"1\"] with data.cfg.list as [4,5]",
      data: "{\"cfg\":{\"list\":[7,8]}}",
    },
    expected: {"r":"[]"},
  },
  {
    name: "a root replacement suppresses ground reads of old rules",
    args: {
      query: "data.test.original with data as {\"test\":{\"new\":2}}",
      modules: ["package test\noriginal := 1"],
    },
    expected: {"r":"[]"},
  },
  {
    name: "package replacement masks its rules while the parent extent preserves packages",
    args: {
      query: "data with data.test as {\"new\":2}",
      modules: ["package test.child\noriginal := 1"],
    },
    expected: {"r":"[{\"expressions\":[{\"text\":\"data with data.test as {\\\"new\\\":2}\",\"value\":{\"test\":{\"child\":{},\"new\":2}}}]}]"},
  },
  {
    name: "scope replaces a conflicting rule without evaluating it",
    args: {
      query: "data.test with data.test.conflict as false",
      modules: ["package test\nconflict := 1\nconflict := 2\nother := 3"],
    },
    expected: {"r":"[{\"expressions\":[{\"text\":\"data.test with data.test.conflict as false\",\"value\":{\"conflict\":false,\"other\":3}}]}]"},
  },
  {
    name: "an unrelated override preserves the conflict and source locations",
    args: {
      query: "data.test.conflict with data.cfg.x as 7",
      modules: ["package test\nconflict := data.cfg.x","package test\n\nconflict := 2"],
    },
    expected: {"e":{"code":"eval_conflict_error","message":"rule data.test.conflict produced conflicting values:\n  7 at module-0.rego:2\n  2 at module-1.rego:3"}},
  },
  {
    name: "enumerating a data package can skip conflicting sibling rules",
    args: {
      query: "data[k].ok with data.extra.ok as 7",
      modules: ["package test\nok := 1","package other\nconflict := 2\nconflict := 3"],
    },
    expected: {"r":"[{\"bindings\":{\"k\":\"extra\"},\"expressions\":[{\"text\":\"data[k].ok with data.extra.ok as 7\",\"value\":7}]},{\"bindings\":{\"k\":\"test\"},\"expressions\":[{\"text\":\"data[k].ok with data.extra.ok as 7\",\"value\":1}]}]"},
  },
  {
    name: "partial virtual replacements are checked on unused rules",
    args: {
      query: "true",
      modules: ["package test\nobj := {\"existing\":1}\nunused if { true with data.test.obj.existing as 0 }"],
    },
    expected: {"e":{"code":"rego_compile_error","message":"with keyword cannot partially replace virtual document(s)"}},
  },
  {
    name: "partial virtual replacements leave direct rule reads intact in query comprehensions",
    args: {
      query: "[x | x := data.test.obj with data.test.obj.x as 0]",
      modules: ["package test\nobj := {\"x\":1}"],
    },
    expected: {"r":"[{\"expressions\":[{\"text\":\"[x | x := data.test.obj with data.test.obj.x as 0]\",\"value\":[{\"x\":1}]}]}]"},
  },
  {
    name: "indexed targets reject variables even when bound to strings",
    args: {
      query: "key := \"a\"; input with input[key] as 1",
    },
    expected: {"e":{"code":"eval_conflict_error","message":"bad document path"}},
  },
  {
    name: "a missing replacement short-circuits before checking path types",
    args: {
      query: "input with input[0] as 1 with input.a as input.missing",
    },
    expected: {"r":"[]"},
  },
  {
    name: "strict builtin errors carry out of the derived context",
    args: {
      query: "data.test.p with input as 0",
      input: "2",
      modules: ["package test\np := 1 / input"],
      strict: true,
    },
    expected: {"e":{"code":"eval_builtin_error","message":"div: divide by zero"}},
  },
  {
    name: "a replacement can enumerate and bind variables without capturing false",
    args: {
      query: "input.item with input.item as input.values[i]",
      input: "{\"values\":[false,true,7]}",
    },
    expected: {"r":"[{\"bindings\":{\"i\":1},\"expressions\":[{\"text\":\"input.item with input.item as input.values[i]\",\"value\":true}]},{\"bindings\":{\"i\":2},\"expressions\":[{\"text\":\"input.item with input.item as input.values[i]\",\"value\":7}]}]"},
  },
  {
    name: "a deterministic replacement still permits capturing false",
    args: {
      query: "input.item with input.item as input.values[input.key]",
      input: "{\"values\":[false,true,7],\"key\":0}",
    },
    expected: {"r":"[{\"expressions\":[{\"text\":\"input.item with input.item as input.values[input.key]\",\"value\":false}]}]"},
  },
  {
    name: "successive modified query expressions capture independent values",
    args: {
      query: "input with input as 1; input with input as 2",
    },
    expected: {"r":"[{\"expressions\":[{\"text\":\"input with input as 1\",\"value\":1},{\"text\":\"input with input as 2\",\"value\":2}]}]"},
  },
  {
    name: "a replacement can expose a field on a previously scalar virtual document",
    args: {
      query: "data.ex.x.y with data.ex.x as {\"y\":3}; data.ex.x",
      modules: ["package ex\nx := 1"],
    },
    expected: {"r":"[{\"expressions\":[{\"text\":\"data.ex.x.y with data.ex.x as {\\\"y\\\":3}\",\"value\":3},{\"text\":\"data.ex.x\",\"value\":1}]}]"},
  },
  {
    name: "a partial virtual replacement takes precedence over a ref type error",
    args: {
      query: "data.ex.x.y with data.ex.x.y as 3",
      modules: ["package ex\nx := 1"],
    },
    expected: {"e":{"code":"rego_compile_error","message":"with keyword cannot partially replace virtual document(s)"}},
  },
  {
    name: "enumeration under a data modifier hides the stored system document",
    args: {
      query: "data[k] with data.foo as 7",
      data: "{\"system\":{\"old\":2}}",
    },
    expected: {"r":"[{\"bindings\":{\"k\":\"foo\"},\"expressions\":[{\"text\":\"data[k] with data.foo as 7\",\"value\":7}]}]"},
  },
  {
    name: "a partial replacement introduces a string-keyed namespace",
    args: {
      query: "data.a[1] with data.a.foo as 7",
      data: "{\"a\":[4,5]}",
    },
    expected: {"e":{"code":"rego_type_error","message":"undefined ref: data.a[1]"}},
  },
  {
    name: "objects replaced by scalars can be extended into objects again",
    args: {
      query: "input with input.a as null with input.a.x as 4",
      input: "{\"a\":{\"old\":1},\"keep\":2}",
    },
    expected: {"r":"[{\"expressions\":[{\"text\":\"input with input.a as null with input.a.x as 4\",\"value\":{\"a\":{\"x\":4},\"keep\":2}}]}]"},
  },
  {
    name: "root and descendant modifiers retain source order",
    args: {
      query: "input with input.a as 1 with input as null with input.b as 2",
    },
    expected: {"r":"[{\"expressions\":[{\"text\":\"input with input.a as 1 with input as null with input.b as 2\",\"value\":{\"b\":2}}]}]"},
  },
  {
    name: "a negated literal restores the original document scope",
    args: {
      query: "not data.test.p with input as false; data.test.p",
      modules: ["package test\np := input"],
      input: "true",
    },
    expected: {"r":"[{\"expressions\":[{\"text\":\"not data.test.p with input as false\",\"value\":true},{\"text\":\"data.test.p\",\"value\":true}]}]"},
  },
];

for (const { name, args, expected } of cases) {
  test(name, () => {
    if (expected.e) assert.throws(() => rego(args), { name: 'RegoError', ...expected.e });
    else assert.equal(rego(args), expected.r);
  });
}
