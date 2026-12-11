import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

const p = (...lines) => ['package test', ...lines, ''].join('\n');
const f = 'data.test.f';
const cases = [
  ['repeated variables across nested argument patterns',
    [p('f(x, {"id": [x, y]}) := y')], `${f}(1.0, {"id": [1, "ok"]}, out)`],
  ['a repeated argument variable rejects unequal inputs',
    [p('f(x, {"id": [x, y]}) := y')], `${f}(1, {"id": [2, "no"]})`],
  ['an output pattern can capture a defined false value',
    [p('f(x) := {"id": x, "ok": false}')], `${f}("a", {"id": id, "ok": false})`],
  ['a defined false result takes precedence over a default',
    [p('default f(_) := null', 'f("present") := false')], `[${f}("present")]`],
  ['cached calls share numerically equal arguments',
    [p('f(x) := x')], `[${f}(1.0), ${f}(1), ${f}(1e0), ${f}(2)]`],
  ['equal redos keep the first numeric spelling in the cache',
    [p('f(_) := input.values[_]')], `[${f}(0), ${f}(0)]`, '{"values":[1.0,1,1e0]}'],
  ['function arguments and body bindings stay local',
    [p('f(x) := y if { y := x; x }', 'g(y) := f(y)')],
    'x := "caller"; data.test.g("callee", y)'],
  ['the first unequal value per definition appears in a conflict',
    [p('f(_) := input.first[_]', 'f(_) := input.second[_]', 'f(_) := input.third[_]')],
    `${f}(0, out)`, '{"first":[1.0,1,2,3],"second":[1,4,5],"third":[2,6]}'],
  ['conflict locations preserve leading lines and file-name order',
    ['\n# module heading\n' + p('f(_) := "first"'), ...Array(9).fill(p('')),
      p('', 'f(_) := "second"'), p('f(_) := "third"')], `${f}(0)`],
  ['conflict rendering bounds the number of reported values',
    [p(...Array.from({ length: 12 }, (_, n) => `f(_) := ${n}`))], `${f}(0)`],
  ['conflict rendering truncates by code point',
    [p('f(_) := input.long', 'f(_) := {"other": false}')],
    `${f}(0)`, JSON.stringify({ long: '😀'.repeat(82) })],
  ['computed results that agree do not duplicate a row',
    [p('f(x) := x', 'f(x) := input.result')], `${f}(1.0, out)`, '{"result":1}'],
  ['matching a prior argument can ground a later set pattern',
    [p('f(x, {x}) := x')], `${f}("x", {"x"})`],
  ['different inputs can each produce different values',
    [p('f("a") := 0', 'f("b") := 1')],
    'data.test.f(input[i], out)', '["b","a","c"]'],
  ['an output pattern filters conflicts and the accepted value is cached',
    [p('f(_) := [1, 2]', 'f(_) := [1, 3]')], `${f}(0, [x, 2]); ${f}(0, out)`],
  ['a ground output binds a head variable before the body runs',
    [p('f(_) := y if { y := 2; 1 / input.zero }', 'f(_) := 1')], `${f}(0, 1)`, '{"zero":0}', true],
  ['the output constraint reaches a directly returned function call',
    [p('f(x) := x', 'f(x) := 2', 'g(x) := f(x)')], 'data.test.g(0, 2)'],
  ['references in output arguments are evaluated before calling the function',
    [p('f(_) := 1', 'f(_) := 2')], `${f}(0, input.targets[i])`, '{"targets":[3,2,0,1]}'],
  ['an object output constrains a call beneath a key bound by an argument',
    [p('g(_) := 1', 'g(_) := 2', 'f(x) := {x: g(x)}')], `${f}("a", {"a": 1})`],
  ['a partial output binds known result fields with the caller’s spelling',
    [p('f(x) := [x, y] if y := input.test[x]')], `${f}("k", [x, 2]); ${f}("k", out)`, '{"test":{"k":2.0}}'],
];

// Canonical responses from OPA v1.23.0, each confirmed by three evaluations.
const expected = [
  "[{\"bindings\":{\"out\":\"ok\"},\"expressions\":[{\"text\":\"data.test.f(1.0, {\\\"id\\\": [1, \\\"ok\\\"]}, out)\",\"value\":true}]}]",
  "[]",
  "[{\"bindings\":{\"id\":\"a\"},\"expressions\":[{\"text\":\"data.test.f(\\\"a\\\", {\\\"id\\\": id, \\\"ok\\\": false})\",\"value\":true}]}]",
  '[{"expressions":[{"text":"[data.test.f(\\"present\\")]","value":[false]}]}]',
  "[{\"expressions\":[{\"text\":\"[data.test.f(1.0), data.test.f(1), data.test.f(1e0), data.test.f(2)]\",\"value\":[1.0,1.0,1.0,2]}]}]",
  "[{\"expressions\":[{\"text\":\"[data.test.f(0), data.test.f(0)]\",\"value\":[1.0,1.0]}]}]",
  "[{\"bindings\":{\"x\":\"caller\",\"y\":\"callee\"},\"expressions\":[{\"text\":\"x := \\\"caller\\\"\",\"value\":true},{\"text\":\"data.test.g(\\\"callee\\\", y)\",\"value\":true}]}]",
  [
    "function data.test.f produced conflicting values for the same inputs:",
    "  1.0 at module-0.rego:2",
    "  2 at module-0.rego:2",
    "  4 at module-0.rego:3",
    "  2 at module-0.rego:4",
  ].join('\n'),
  [
    "function data.test.f produced conflicting values for the same inputs:",
    "  \"first\" at module-0.rego:4",
    "  \"second\" at module-10.rego:3",
    "  \"third\" at module-11.rego:2",
  ].join('\n'),
  [
    "function data.test.f produced conflicting values for the same inputs:",
    "  0 at module-0.rego:2",
    "  1 at module-0.rego:3",
    "  2 at module-0.rego:4",
    "  3 at module-0.rego:5",
    "  4 at module-0.rego:6",
    "  5 at module-0.rego:7",
    "  6 at module-0.rego:8",
    "  7 at module-0.rego:9",
    "  8 at module-0.rego:10",
    "  9 at module-0.rego:11",
    "  ...",
  ].join('\n'),
  [
    "function data.test.f produced conflicting values for the same inputs:",
    "  \"😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀... at module-0.rego:2",
    "  {\"other\": false} at module-0.rego:3",
  ].join('\n'),
  "[{\"bindings\":{\"out\":1.0},\"expressions\":[{\"text\":\"data.test.f(1.0, out)\",\"value\":true}]}]",
  "[{\"expressions\":[{\"text\":\"data.test.f(\\\"x\\\", {\\\"x\\\"})\",\"value\":\"x\"}]}]",
  "[{\"bindings\":{\"i\":0,\"out\":1},\"expressions\":[{\"text\":\"data.test.f(input[i], out)\",\"value\":true}]},{\"bindings\":{\"i\":1,\"out\":0},\"expressions\":[{\"text\":\"data.test.f(input[i], out)\",\"value\":true}]}]",
  '[{"bindings":{"out":[1,2],"x":1},"expressions":[{"text":"data.test.f(0, [x, 2])","value":true},{"text":"data.test.f(0, out)","value":true}]}]',
  '[{"expressions":[{"text":"data.test.f(0, 1)","value":true}]}]',
  '[{"expressions":[{"text":"data.test.g(0, 2)","value":true}]}]',
  '[{"bindings":{"i":1},"expressions":[{"text":"data.test.f(0, input.targets[i])","value":true}]}]',
  '[{"expressions":[{"text":"data.test.f(\\"a\\", {\\"a\\": 1})","value":true}]}]',
  '[{"bindings":{"out":["k",2],"x":"k"},"expressions":[{"text":"data.test.f(\\"k\\", [x, 2])","value":true},{"text":"data.test.f(\\"k\\", out)","value":true}]}]',
];

for (const [index, [name, modules, query, input, strict]] of cases.entries()) {
  test(name, () => {
    const answer = expected[index];
    const request = { modules, query, input, strict };
    if (answer.startsWith('[')) {
      assert.equal(rego(request), answer);
    } else {
      assert.throws(() => rego(request), { code: 'eval_conflict_error', message: answer });
    }
  });
}
