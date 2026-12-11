import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';
import { parseExact, resultSetText } from '../tools/canon.mjs';

// Rows and parse codes captured from OPA v1.23.0. JSON preserves number spellings.
const cases = [
  [{ query: '[{input.z, input.a}, {input.a: "a", input.z: "z"}]', input: '{"z":1,"a":1e0}' }, ['{"value":[[1e0],{"1e0":"z"}]}']],
  [{ query: '{input.z: "z", input.a: "a"}', input: '{"z":1,"a":1e0}' }, ['{"value":{"1e0":"z"}}']],
  [{ query: '{[input.z]: "z", [input.a]: "a"}', input: '{"z":1.0,"a":1}' }, ['{"value":{"[1]":"z"}}']],
  [{ query: '{[1e0]: input.missing, [1]: false}', input: '{}' }, ['{"value":{"[1e0]":false}}']],
  [{ query: '{{2,1e0},{1,2.0}}' }, ['{"value":[[1e0,2]]}']],
  [{ query: '{input.a, 1.0}', input: '{"a":1}' }, ['{"value":[1.0]}']],
  [{ query: '{[input.a], [1.0]}', input: '{"a":1}' }, ['{"value":[[1.0]]}']],
  [{ query: '{[input.a], [1.0], input.b}', input: '{"a":1,"b":[1.000]}' }, ['{"value":[[1.000]]}']],
  [{ query: '{[1.0], [input.a], input.b}', input: '{"a":1,"b":[1.000]}' }, ['{"value":[[1.000]]}']],
  [{ query: '{input: "root", input.a: "path"}', input: '{"a":{}}' }, ['{"value":{"{\\"a\\":{}}":"root","{}":"path"}}']],
  [{ query: '{input: "root", data.x: "path"}', input: '{}', data: '{"x":{}}' }, ['{"value":{"{}":"root"}}']],
  [{ query: '{data.x: "path", input: "root"}', input: '{}', data: '{"x":{}}' }, ['{"value":{"{}":"root"}}']],
  [{ query: '{input.arr[i]: input.arr[j], "same": null}', input: '{"arr":["same",0]}' }, [
    '{"bindings":{"i":0,"j":0},"value":{"same":"same"}}',
    '{"bindings":{"i":0,"j":1},"value":{"same":0}}',
    '{"bindings":{"i":1,"j":0},"value":{"0":"same","same":null}}',
    '{"bindings":{"i":1,"j":1},"value":{"0":0,"same":null}}',
  ]],
  [{ query: '{input.arr[i], input.arr[j]}', input: '{"arr":[1.0,1]}' }, [
    '{"bindings":{"i":0,"j":0},"value":[1.0]}',
    '{"bindings":{"i":0,"j":1},"value":[1.0]}',
    '{"bindings":{"i":1,"j":0},"value":[1]}',
    '{"bindings":{"i":1,"j":1},"value":[1]}',
  ]],
  [{ query: '{input.items[i], {"outer": [i]}}', input: '{"items":[[1,2],{"k":true},[1,2]]}' }, [
    '{"bindings":{"i":0},"value":[[1,2],{"outer":[0]}]}',
    '{"bindings":{"i":1},"value":[{"k":true},{"outer":[1]}]}',
    '{"bindings":{"i":2},"value":[[1,2],{"outer":[2]}]}',
  ]],
  [{
    query: 'data.example.p[input.pick]',
    modules: ['package example\n\np := {input.pick, {"n": 1}, set()}\n'],
    input: '{"pick":{"a":[1,2]}}',
  }, ['{"value":{"a":[1,2]}}']],
  [{ query: '{input.arr[i]: input.arr[j]}', input: '{"arr":[false,false,null]}' }, [
    '{"bindings":{"i":0,"j":0},"value":{"false":false}}',
    '{"bindings":{"i":0,"j":1},"value":{"false":false}}',
    '{"bindings":{"i":0,"j":2},"value":{"false":null}}',
    '{"bindings":{"i":1,"j":0},"value":{"false":false}}',
    '{"bindings":{"i":1,"j":1},"value":{"false":false}}',
    '{"bindings":{"i":1,"j":2},"value":{"false":null}}',
    '{"bindings":{"i":2,"j":0},"value":{"null":false}}',
    '{"bindings":{"i":2,"j":1},"value":{"null":false}}',
    '{"bindings":{"i":2,"j":2},"value":{"null":null}}',
  ]],
  [{ query: '[input.arr[i], {"index": i, "value": input.arr[i]}]', input: '{"arr":[false,null]}' }, [
    '{"bindings":{"i":0},"value":[false,{"index":0,"value":false}]}',
    '{"bindings":{"i":1},"value":[null,{"index":1,"value":null}]}',
  ]],
  [{ query: '{(input.x): 1, input.x: 2}', input: '{"x":false}' }, ['{"value":{"false":2}}']],
  [{ query: '{input.x: input.absent, (input.x): false}', input: '{"x":false}' }, ['{"value":{"false":false}}']],
  [{ query: '{[], set()}' }, ['{"value":[[],[]]}']],
  [{ query: '[[,false,null,], {,null:0,}, {,true,}, set( # empty\n)]' }, ['{"value":[[false,null],{"null":0},[true],[]]}']],
  [{ query: '[,]' }, 'rego_parse_error'],
  [{ query: '{,}' }, 'rego_parse_error'],
  [{ query: '[1,,]' }, 'rego_parse_error'],
  [{ query: '{1, "x": 2}' }, 'rego_parse_error'],
  [{ query: '{1:2,3}' }, 'rego_parse_error'],
  [{ query: '[1 2]' }, 'rego_parse_error'],
  [{ query: '[1 | true;]' }, 'rego_parse_error'],
  [{ query: '[1 | ]' }, 'rego_parse_error'],
  [{ query: '{true:1|true;}' }, 'rego_parse_error'],
];

for (const [input, expected] of cases) {
  test(input.query, () => {
    if (expected === 'rego_parse_error') {
      assert.throws(() => rego(input), { name: 'RegoError', code: expected });
      return;
    }
    const rows = expected.map((json) => {
      const { value, ...row } = parseExact(json);
      return { ...row, expressions: [{ text: input.query, value }] };
    });
    assert.equal(rego(input), resultSetText(rows));
  });
}
