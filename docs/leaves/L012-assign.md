# L012 assignment

The `locals` stage walks each body in source order. An assignment visits the
initializer and modifier values before introducing its targets. Comprehensions
and quantified bodies inherit the surrounding variables and can declare their
own. A rule head sees the declarations in its branch's body.

A rewritten variable carries `sourceName` for diagnostics. The outer query
keeps source names so the credited API can collect its bindings. Rule bodies
and nested scopes use fresh internal names. The assignment special evaluates
the initializer lazily and passes each result to the core matcher.

The credited modules stage also checks declarations before the `locals` stage.
The leaf validates assignment targets before the type and safety checks.
It distinguishes bare document values from indexed uses when a query assigns
to `input` or `data`. It also marks explicit two-argument `assign` expressions
so the module resolver recognizes their locals. General declaration checks
belong to L032.

The tests use OPA v1.23.0 expectations and exercise scope rewriting at the AST
boundary for features whose parsers or evaluators are still stubs. Assignment
validation behavior was checked against `v1/ast/compile.go` and term ordering
against `v1/ast/compare.go` in OPA v1.23.0, copyright The OPA Authors, under the
Apache License 2.0 reproduced in the repository's [NOTICE](../../NOTICE.md).
