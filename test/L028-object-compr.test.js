import assert from 'node:assert/strict';
import test from 'node:test';
import { rego } from '../src/index.js';

// Canonical outcomes captured from OPA v1.23.0.
const cases = [
  {
    name: 'head references bind variables before a composite key is materialized',
    args: { query: '{[j, input[i]]: input[j] | true}', input: '[11,22]' },
    expected: {
      r: '[{"expressions":[{"text":"{[j, input[i]]: input[j] | true}","value":{"[0,11]":11,"[0,22]":11,"[1,11]":22,"[1,22]":22}}]}]'
    }
  },
  {
    name: 'head references in composite values can produce conflicting entries',
    args: { query: '{"k": [i, input[i]] | true}', input: '[11,22]' },
    expected: { e: { code: 'eval_conflict_error', message: 'object keys must be unique' } }
  },
  {
    name: "head value binds a variable inside an array key",
    args: {
      query: "{[i]: input[i] | true}",
      input: "[8,9]"
    },
    expected: {
      r: "[{\"expressions\":[{\"text\":\"{[i]: input[i] | true}\",\"value\":{\"[0]\":8,\"[1]\":9}}]}]"
    }
  },
  {
    name: "head-only variables do not become query bindings",
    args: {
      query: "obj := {i: input[i] | true}",
      input: "[8,9]"
    },
    expected: {
      r: "[{\"bindings\":{\"obj\":{\"0\":8,\"1\":9}},\"expressions\":[{\"text\":\"obj := {i: input[i] | true}\",\"value\":true}]}]"
    }
  },
  {
    name: "equal composite keys preserve their first spelling and replace equal values",
    args: {
      query: "{k: v | r := input[_]; k := r[0]; v := r[1]}",
      input: "[[{\"a\":[1.0]},[2e0]],[{\"a\":[1]},[2.00]]]"
    },
    expected: {
      r: "[{\"expressions\":[{\"text\":\"{k: v | r := input[_]; k := r[0]; v := r[1]}\",\"value\":{\"{\\\"a\\\":[1.0]}\":[2.00]}}]}]"
    }
  },
  {
    name: "null values participate in conflict detection",
    args: {
      query: "{r[0]: r[1] | r := input[_]}",
      input: "[[[1.0],null],[[1],false]]",
      strict: true
    },
    expected: {
      e: {
        code: "eval_conflict_error",
        message: "object keys must be unique"
      }
    }
  },
  {
    name: "undefined head values omit individual entries",
    args: {
      query: "{input[i].key: input[i].value | true}",
      input: "[{\"key\":\"x\",\"value\":null},{\"key\":\"z\"},{\"value\":1},{\"key\":\"y\",\"value\":false}]"
    },
    expected: {
      r: "[{\"expressions\":[{\"text\":\"{input[i].key: input[i].value | true}\",\"value\":{\"x\":null,\"y\":false}}]}]"
    }
  },
  {
    name: "nested comprehensions capture the current row and shadow outer locals",
    args: {
      query: "x := \"outer\"; obj := {i: {j: x | x := ys[j]} | ys := input[i]}; [x, obj]",
      input: "[[10,20],[30]]"
    },
    expected: {
      r: "[{\"bindings\":{\"obj\":{\"0\":{\"0\":10,\"1\":20},\"1\":{\"0\":30}},\"x\":\"outer\"},\"expressions\":[{\"text\":\"x := \\\"outer\\\"\",\"value\":true},{\"text\":\"obj := {i: {j: x | x := ys[j]} | ys := input[i]}\",\"value\":true},{\"text\":\"[x, obj]\",\"value\":[\"outer\",{\"0\":{\"0\":10,\"1\":20},\"1\":{\"0\":30}}]}]}]"
    }
  },
  {
    name: "an empty body result yields an empty object",
    args: {
      query: "{input.missing: false | false}"
    },
    expected: {
      r: "[{\"expressions\":[{\"text\":\"{input.missing: false | false}\",\"value\":{}}]}]"
    }
  },
  {
    name: "conflicts are discovered before looking up an unrelated key",
    args: {
      query: "{input[i]: i | true}[\"other\"]",
      input: "[\"x\",\"x\"]"
    },
    expected: {
      e: {
        code: "eval_conflict_error",
        message: "object keys must be unique"
      }
    }
  },
  {
    name: "nested objects can be used as keys",
    args: {
      query: "{{j: x | x := row[j]}: i | row := input[i]}",
      input: "[[4],[7]]"
    },
    expected: {
      r: "[{\"expressions\":[{\"text\":\"{{j: x | x := row[j]}: i | row := input[i]}\",\"value\":{\"{\\\"0\\\":4}\":0,\"{\\\"0\\\":7}\":1}}]}]"
    }
  },
  {
    name: "string keys can coincide with the JSON form of numeric keys",
    args: {
      query: "{k: i | k := [1,\"1\"][i]}"
    },
    expected: {
      r: "[{\"expressions\":[{\"text\":\"{k: i | k := [1,\\\"1\\\"][i]}\",\"value\":{\"1\":1}}]}]"
    }
  },
  {
    name: "failed head key and conflicts in a head value",
    args: {
      query: "{input.missing: {\"k\": v | v := input.rows[_]} | true}",
      input: "{\"rows\":[1,2]}"
    },
    expected: {
      r: "[{\"expressions\":[{\"text\":\"{input.missing: {\\\"k\\\": v | v := input.rows[_]} | true}\",\"value\":{}}]}]"
    }
  },
  {
    name: "failed head value and conflicts in a head key",
    args: {
      query: "{{\"k\": v | v := input.rows[_]}: input.missing | true}",
      input: "{\"rows\":[1,2]}"
    },
    expected: {
      e: {
        code: "eval_conflict_error",
        message: "object keys must be unique"
      }
    }
  },
  {
    name: "filter body runs before conflicting projections",
    args: {
      query: "{{\"k\": v | v := input[_]}: false | false}",
      input: "[1,2]"
    },
    expected: {
      r: "[{\"expressions\":[{\"text\":\"{{\\\"k\\\": v | v := input[_]}: false | false}\",\"value\":{}}]}]"
    }
  },
  {
    name: "equal numeric sets retain original key spelling",
    args: {
      query: "{k: v | k := [{1.0, 2}, {2, 1}][i]; v := [1.0,1][i]}"
    },
    expected: {
      r: "[{\"expressions\":[{\"text\":\"{k: v | k := [{1.0, 2}, {2, 1}][i]; v := [1.0,1][i]}\",\"value\":{\"[1.0,2]\":1}}]}]"
    }
  }
];

for (const { name, args, expected } of cases) {
  test(name, () => {
    if (expected.e) assert.throws(() => rego(args), { name: 'RegoError', ...expected.e });
    else assert.equal(rego(args), expected.r);
  });
}

test('object comprehensions require a body', () => {
  for (const query of ['{1: 2 | }', '{1: 2 | # comment\n}']) {
    assert.throws(() => rego({ query }), { name: 'RegoError', code: 'rego_parse_error' });
  }
});
