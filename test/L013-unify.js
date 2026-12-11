import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Env } from '../src/core/env.js';
import { textOf } from '../src/core/text.js';
import { rego } from '../src/index.js';
import { unifyTerms } from '../src/lang/unify.js';
import { parseQuery } from '../src/parser/parser.js';
import { errorRecordText } from '../tools/canon.mjs';

// Canonical outcomes captured with OPA v1.23.0.
const cases = [
  [
    { query: "[a,b,a] = [b,1.0,1]" },
    { r: "[{\"bindings\":{\"a\":1.0,\"b\":1.0},\"expressions\":[{\"text\":\"[a,b,a] = [b,1.0,1]\",\"value\":true}]}]" },
  ],
  [
    { query: "[a,b,c,d] = [b,c,d,1.00]" },
    { r: "[{\"bindings\":{\"a\":1.00,\"b\":1.00,\"c\":1.00,\"d\":1.00},\"expressions\":[{\"text\":\"[a,b,c,d] = [b,c,d,1.00]\",\"value\":true}]}]" },
  ],
  [
    { query: "[x,y,z] = [[y], [z], 1]" },
    { r: "[{\"bindings\":{\"x\":[[1]],\"y\":[1],\"z\":1},\"expressions\":[{\"text\":\"[x,y,z] = [[y], [z], 1]\",\"value\":true}]}]" },
  ],
  [
    { query: "[x,y] = [false,x]" },
    { r: "[{\"bindings\":{\"x\":false,\"y\":false},\"expressions\":[{\"text\":\"[x,y] = [false,x]\",\"value\":true}]}]" },
  ],
  [
    { query: "[x,{x}] = [1,{1}]" },
    { r: "[{\"bindings\":{\"x\":1},\"expressions\":[{\"text\":\"[x,{x}] = [1,{1}]\",\"value\":true}]}]" },
  ],
  [
    { query: "[{x},x] = [{1},1]" },
    { r: "[]" },
  ],
  [
    { query: "input.a[i] = input.b[j]", input: "{\"a\":[null,2,false],\"b\":[false,9,null]}" },
    { r: "[{\"bindings\":{\"i\":0,\"j\":2},\"expressions\":[{\"text\":\"input.a[i] = input.b[j]\",\"value\":true}]},{\"bindings\":{\"i\":2,\"j\":0},\"expressions\":[{\"text\":\"input.a[i] = input.b[j]\",\"value\":true}]}]" },
  ],
  [
    { query: "[x,input[x]] = [1e0,y]", input: "[10,20]" },
    { r: "[{\"bindings\":{\"x\":1,\"y\":20},\"expressions\":[{\"text\":\"[x,input[x]] = [1e0,y]\",\"value\":true}]}]" },
  ],
  [
    { query: "[[x], [x]] = input[i]", input: "[[[1],[2]],[[1e0],[1.0]],[[false],[false]],[[null],[null]]]" },
    { r: "[{\"bindings\":{\"i\":1,\"x\":1e0},\"expressions\":[{\"text\":\"[[x], [x]] = input[i]\",\"value\":true}]},{\"bindings\":{\"i\":2,\"x\":false},\"expressions\":[{\"text\":\"[[x], [x]] = input[i]\",\"value\":true}]},{\"bindings\":{\"i\":3,\"x\":null},\"expressions\":[{\"text\":\"[[x], [x]] = input[i]\",\"value\":true}]}]" },
  ],
  [
    { query: "input[i] = {\"a\": [x], \"b\": x}", input: "[{\"a\":[1.0],\"b\":1},{\"a\":[2],\"b\":3}]" },
    { r: "[{\"bindings\":{\"i\":0,\"x\":1.0},\"expressions\":[{\"text\":\"input[i] = {\\\"a\\\": [x], \\\"b\\\": x}\",\"value\":true}]}]" },
  ],
  [
    { query: "{\"a\": [x], \"b\": _} := input[i]", input: "[{\"a\":[1],\"b\":2},{\"a\":[1],\"c\":2},{\"a\":[2],\"b\":3}]" },
    { r: "[{\"bindings\":{\"i\":0,\"x\":1},\"expressions\":[{\"text\":\"{\\\"a\\\": [x], \\\"b\\\": _} := input[i]\",\"value\":true}]},{\"bindings\":{\"i\":2,\"x\":2},\"expressions\":[{\"text\":\"{\\\"a\\\": [x], \\\"b\\\": _} := input[i]\",\"value\":true}]}]" },
  ],
  [
    { query: "{[1,false]: x, {2,1}: y} = {{1,2}: false,[1.0,false]: null}" },
    { r: "[{\"bindings\":{\"x\":null,\"y\":false},\"expressions\":[{\"text\":\"{[1,false]: x, {2,1}: y} = {{1,2}: false,[1.0,false]: null}\",\"value\":true}]}]" },
  ],
  [
    { query: "{null:x,false:y,0:z} := {false:true,0:[],null:{}}" },
    { r: "[{\"bindings\":{\"x\":{},\"y\":true,\"z\":[]},\"expressions\":[{\"text\":\"{null:x,false:y,0:z} := {false:true,0:[],null:{}}\",\"value\":true}]}]" },
  ],
  [
    { query: "k = \"a\"; {k:x,\"z\":x} = {k:1.0,\"z\":1}" },
    { r: "[{\"bindings\":{\"k\":\"a\",\"x\":1.0},\"expressions\":[{\"text\":\"k = \\\"a\\\"\",\"value\":true},{\"text\":\"{k:x,\\\"z\\\":x} = {k:1.0,\\\"z\\\":1}\",\"value\":true}]}]" },
  ],
  [
    { query: "{input.k:x,\"z\":x} = input.o", input: "{\"k\":\"a\",\"o\":{\"a\":1.0,\"z\":1}}" },
    { r: "[{\"bindings\":{\"x\":1.0},\"expressions\":[{\"text\":\"{input.k:x,\\\"z\\\":x} = input.o\",\"value\":true}]}]" },
  ],
  [
    { query: "{input.a:1, input.b:2} = {\"p\":2}", input: "{\"a\":\"p\",\"b\":\"p\"}" },
    { r: "[]" },
  ],
  [
    { query: "x = {input.a:1, input.b:2}", input: "{\"a\":\"p\",\"b\":\"p\"}" },
    { r: "[{\"bindings\":{\"x\":{\"p\":2}},\"expressions\":[{\"text\":\"x = {input.a:1, input.b:2}\",\"value\":true}]}]" },
  ],
  [
    { query: "x = (false == true)" },
    { r: "[{\"bindings\":{\"x\":false},\"expressions\":[{\"text\":\"x = (false == true)\",\"value\":true}]}]" },
  ],
  [
    { query: "[(false == true), x] = [x, false]" },
    { r: "[{\"bindings\":{\"x\":false},\"expressions\":[{\"text\":\"[(false == true), x] = [x, false]\",\"value\":true}]}]" },
  ],
  [
    { query: "equal(input[i], true) = value", input: "[null,true,false]" },
    { r: "[{\"bindings\":{\"i\":0,\"value\":false},\"expressions\":[{\"text\":\"equal(input[i], true) = value\",\"value\":true}]},{\"bindings\":{\"i\":1,\"value\":true},\"expressions\":[{\"text\":\"equal(input[i], true) = value\",\"value\":true}]},{\"bindings\":{\"i\":2,\"value\":false},\"expressions\":[{\"text\":\"equal(input[i], true) = value\",\"value\":true}]}]" },
  ],
  [
    { query: "eq([x], [false])" },
    { r: "[{\"bindings\":{\"x\":false},\"expressions\":[{\"text\":\"eq([x], [false])\",\"value\":true}]}]" },
  ],
  [
    { query: "x = input.missing", input: "{}" },
    { r: "[]" },
  ],
  [
    { query: "[a] = input", input: "{\"0\":1}" },
    { r: "[]" },
  ],
  [
    { query: "{\"a\":x} := input", input: "{\"a\":false,\"b\":2}" },
    { r: "[]" },
  ],
  [
    { query: "[x,_] := input[_]", input: "[[1,2],[1,3],[2,3]]" },
    { r: "[{\"bindings\":{\"x\":1},\"expressions\":[{\"text\":\"[x,_] := input[_]\",\"value\":true}]},{\"bindings\":{\"x\":1},\"expressions\":[{\"text\":\"[x,_] := input[_]\",\"value\":true}]},{\"bindings\":{\"x\":2},\"expressions\":[{\"text\":\"[x,_] := input[_]\",\"value\":true}]}]" },
  ],
  [
    { query: "[x, \"bad\"] := [1, 2]" },
    { e: { code: 'rego_compile_error', message: "cannot assign to string" } },
  ],
  [
    { query: "{false: ref[0]} := input", input: "{}" },
    { e: { code: 'rego_compile_error', message: "cannot assign to ref" } },
  ],
  [
    { query: "[false, data.demo.p] = [true, 2]", modules: ["package demo\np := 1\np := 2"] },
    { e: { code: 'eval_conflict_error', message: "rule data.demo.p produced conflicting values:\n  1 at module-0.rego:2\n  2 at module-0.rego:3" } },
  ],
  [
    { query: "[input.missing, data.demo.p] = [1, 2]", input: "{}", modules: ["package demo\np := 1\np := 2"] },
    { r: "[]" },
  ],
  [
    { query: "[{k:v},k] = [{k:2},\"a\"]" },
    { r: "[{\"bindings\":{\"k\":\"a\",\"v\":2},\"expressions\":[{\"text\":\"[{k:v},k] = [{k:2},\\\"a\\\"]\",\"value\":true}]}]" },
  ],
  [
    { query: "[x,y] = [{\"a\":{y}},1]" },
    { r: "[{\"bindings\":{\"x\":{\"a\":[1]},\"y\":1},\"expressions\":[{\"text\":\"[x,y] = [{\\\"a\\\":{y}},1]\",\"value\":true}]}]" },
  ],
  [
    { query: "[x,x,y] = [{y},{1},1]" },
    { r: "[]" },
  ],
];

for (const [input, expected] of cases) {
  test(input.query, () => {
    if (expected.e) {
      assert.throws(() => rego(input), (error) => error.name === 'RegoError' &&
        errorRecordText(error.code, error.message) === JSON.stringify(expected));
    } else {
      assert.equal(rego(input), expected.r);
    }
  });
}

// The credited compiler rejects these safe aliases before evaluation.
const deferredBindings = [
  ['[x,x] = [[y],[1]]', { x: '[1]', y: '1' }],
  ['[x,{k:x},k] = [y,{k:1},"a"]', { k: '"a"', x: '1', y: '1' }],
];

for (const [query, bindings] of deferredBindings) {
  test(`unifyTerms grounds aliases in ${query}`, () => {
    const [{ term }] = parseQuery(query);
    const envs = [...unifyTerms(...term.args, Env.of(null))];
    const results = envs.map((env) =>
      Object.fromEntries(env.names().map((name) => [name, textOf(env.lookup(name))])));
    assert.deepEqual(results, [bindings]);
  });
}
