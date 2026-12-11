import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

// Expected records were obtained from OPA v1.23.0.
const cases = [
  [
    "binds a partial object key from the value ref in a merged package",
    {
      modules: ["package warehouse\nassign := 1\nslots[k] := input.stock[k]"],
      data: '{"warehouse":{"stored":true}}',
      input: '{"stock":{"low":false,"missing":null}}',
      query: "data.warehouse",
    },
    '[{"expressions":[{"text":"data.warehouse","value":{"assign":1,"slots":{"low":false,"missing":null},"stored":true}}]}]',
  ],
  [
    "merges nested namespaces, retaining base siblings and exact numbers",
    {
      modules: ["package warehouse\nstock.eu.count := 4\nstock.us.available := false\nstock.us.missing := input.missing"],
      data: "{\"warehouse\":{\"stock\":{\"us\":{\"on_hand\":9007199254740993},\"eu\":{\"labels\":[\"winter\"]}}},\"unrelated\":null}",
      query: "data",
    },
    "[{\"expressions\":[{\"text\":\"data\",\"value\":{\"unrelated\":null,\"warehouse\":{\"stock\":{\"eu\":{\"count\":4,\"labels\":[\"winter\"]},\"us\":{\"available\":false,\"on_hand\":9007199254740993}}}}}]}]",
  ],
  [
    "enumerates nested base and virtual siblings with the same package key",
    {
      modules: ["package warehouse.stock\nflag := false\nnil := null"],
      data: "{\"warehouse\":{\"stock\":{\"base\":0},\"returns\":{\"ready\":true}}}",
      query: "data.warehouse[k][field]",
    },
    "[{\"bindings\":{\"field\":\"base\",\"k\":\"stock\"},\"expressions\":[{\"text\":\"data.warehouse[k][field]\",\"value\":0}]},{\"bindings\":{\"field\":\"nil\",\"k\":\"stock\"},\"expressions\":[{\"text\":\"data.warehouse[k][field]\",\"value\":null}]},{\"bindings\":{\"field\":\"ready\",\"k\":\"returns\"},\"expressions\":[{\"text\":\"data.warehouse[k][field]\",\"value\":true}]}]",
  ],
  [
    "keeps system data visible at its explicit path",
    {
      modules: ["package warehouse\nready := true","package system\nvirtual := 4"],
      data: "{\"system\":{\"stored\":true},\"warehouse\":{\"open\":false}}",
      query: "data.system; data",
    },
    "[{\"expressions\":[{\"text\":\"data.system\",\"value\":{\"stored\":true,\"virtual\":4}},{\"text\":\"data\",\"value\":{\"warehouse\":{\"open\":false,\"ready\":true}}}]}]",
  ],
  [
    "keeps arrays in materialized documents while selecting ground virtual rules",
    {
      modules: ["package warehouse\np[0] := \"virtual\""],
      data: "{\"warehouse\":{\"p\":[\"base\",23]}}",
      query: "data.warehouse; data.warehouse.p; data.warehouse.p[0]; data.warehouse.p[\"0\"]",
    },
    "[{\"expressions\":[{\"text\":\"data.warehouse\",\"value\":{\"p\":[\"base\",23]}},{\"text\":\"data.warehouse.p\",\"value\":[\"base\",23]},{\"text\":\"data.warehouse.p[0]\",\"value\":\"virtual\"},{\"text\":\"data.warehouse.p[\\\"0\\\"]\",\"value\":\"base\"}]}]",
  ],
  [
    "merges a base object reached through a numeric tree segment",
    {
      modules: ["package warehouse\np[0].virtual := 2"],
      data: "{\"warehouse\":{\"p\":[{\"stored\":1},23]}}",
      query: "data.warehouse.p[0]",
    },
    "[{\"expressions\":[{\"text\":\"data.warehouse.p[0]\",\"value\":{\"stored\":1,\"virtual\":2}}]}]",
  ],
  [
    "allows numeric and string keys to coexist in dynamic enumeration",
    {
      modules: ["package warehouse\np[1] := \"virtual\""],
      data: "{\"warehouse\":{\"p\":{\"1\":\"base\"}}}",
      query: "data.warehouse.p[k]",
    },
    "[{\"bindings\":{\"k\":\"1\"},\"expressions\":[{\"text\":\"data.warehouse.p[k]\",\"value\":\"base\"}]},{\"bindings\":{\"k\":1},\"expressions\":[{\"text\":\"data.warehouse.p[k]\",\"value\":\"virtual\"}]}]",
  ],
  [
    "rejects a collision behind an unrelated query",
    {
      modules: ["package warehouse\np.q[\"a b\"][\"x/y\"] := input.missing"],
      data: "{\"warehouse\":{\"p\":{\"q\":{\"a b\":{\"x/y\":null}}}}}",
      query: "true",
    },
    { name: 'RegoError', code: "rego_compile_error", message: "conflicting rule for data path warehouse/p/q/a b/x/y found" },
  ],
  [
    "reports the rule path when a stored array blocks an ancestor",
    {
      modules: ["package warehouse\np.child := 1"],
      data: "{\"warehouse\":{\"p\":[]}}",
      query: "true",
    },
    { name: 'RegoError', code: "rego_compile_error", message: "conflicting rule for data path warehouse/p/child found" },
  ],
  [
    "rejects a function name colliding with stored data",
    {
      modules: ["package warehouse\nf(x) := x"],
      data: "{\"warehouse\":{\"f\":{}}}",
      query: "true",
    },
    { name: 'RegoError', code: "rego_compile_error", message: "conflicting rule for data path warehouse/f found" },
  ],
  [
    "rejects a default rule colliding with stored false",
    {
      modules: ["package warehouse\ndefault p := 1"],
      data: "{\"warehouse\":{\"p\":false}}",
      query: "true",
    },
    { name: 'RegoError', code: "rego_compile_error", message: "conflicting rule for data path warehouse/p found" },
  ],
  [
    "rejects base data at the ground prefix of a dynamic ref head",
    {
      modules: ["package warehouse\np[x].extra := 1 if x := \"virtual\""],
      data: "{\"warehouse\":{\"p\":{\"stored\":1}}}",
      query: "true",
    },
    { name: 'RegoError', code: "rego_compile_error", message: "conflicting rule for data path warehouse/p found" },
  ],
  [
    "preserves an empty package with base-only siblings",
    {
      modules: ["package warehouse.empty","package warehouse.live\nhealthy := true"],
      data: "{\"warehouse\":{\"unrelated\":{\"ready\":false}}}",
      query: "data.warehouse",
    },
    "[{\"expressions\":[{\"text\":\"data.warehouse\",\"value\":{\"empty\":{},\"live\":{\"healthy\":true},\"unrelated\":{\"ready\":false}}}]}]",
  ],
  [
    "propagates complete rule conflict locations from a merged extent",
    {
      modules: ["package warehouse\np := 1\np := 2"],
      data: "{\"warehouse\":{\"stored\":true}}",
      query: "data.warehouse",
    },
    { name: 'RegoError', code: "eval_conflict_error", message: "rule data.warehouse.p produced conflicting values:\n  1 at module-0.rego:2\n  2 at module-0.rego:3" },
  ],
  [
    "propagates partial object key conflicts from a merged extent",
    {
      modules: ["package warehouse\np[k] := 1 if k := \"key\"\np[k] := 2 if k := \"key\""],
      data: "{\"warehouse\":{\"stored\":true}}",
      query: "data.warehouse",
    },
    { name: 'RegoError', code: "eval_conflict_error", message: "object keys must be unique" },
  ],
];

for (const [name, source, expected] of cases) {
  test(name, () => {
    if (typeof expected === 'string') assert.equal(rego(source), expected);
    else assert.throws(() => rego(source), expected);
  });
}
