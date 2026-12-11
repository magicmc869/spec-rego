# L029 document modifiers

Each replacement expression reads the surrounding documents. Once all values are
available, the evaluator applies the input and data replacements in source order.
The literal and any rules it calls share a derived context with its own rule cache.
Bindings produced by the literal continue under the surrounding context.

A data scope keeps replacement values and target paths separate from base data.
A reference at or below a target reads the replacement. An enclosing extent
combines the replacement, stored data, and visible virtual rules. Replaced
virtual rules are suppressed before their bodies can run.

The compiler checks for partial replacement of a virtual document in module
bodies and the outer query body. It rechecks references that the credited
compiler would reject based on a virtual document's original shape. At
evaluation time, a document target with a non-string path segment raises
`eval_conflict_error` with `bad document path`. [OPA compiler](https://github.com/open-policy-agent/opa/blob/v1.23.0/v1/ast/compile.go)
and [document replacement](https://github.com/open-policy-agent/opa/blob/v1.23.0/v1/topdown/input.go).

The leaf extends the modules stage and reference evaluator through the
registry. After compilation, it lowers top-level modified literals so the
credited query runner can capture each expression's value and bindings from
replacement terms. Complete rule lookup uses the credited dependency
trampoline through L007. Compatibility paths cover partial rules,
comprehensions and other constructs exercised under a document modifier
while their own registry entries are still stubs. Function targets go
through the registry's `with-function` hook.
