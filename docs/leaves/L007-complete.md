# L007-complete

Each definition runs with empty local bindings. A satisfied body supplies
bindings to the head. The first defined head value keeps its original numeric
spelling, and later values are compared using Rego equality. The context
cache stores resolved values and undefined results by rule set.

A conflict lists the first value and the first unequal value from each
definition, up to ten entries. The diagnostic uses the rule's qualified path
and original module line. [OPA v1.23.0 conflict collection](https://github.com/open-policy-agent/opa/blob/v1.23.0/v1/topdown/conflicts.go)
Division and remainder errors skip the failing argument tuple and accumulate
for strict evaluation. Errors found only while collecting conflict values are
discarded before reporting the conflict.

The credited G01 evaluator reads rule values through its own dependency
trampoline. This leaf wraps data-reference evaluation and supplies it with a
private tree whose complete nodes delegate to the registered evaluator.
Compilation and base-document conflict checks retain the original rule tree
and parsed rules. The modules-stage wrapper reruns rejected reference checks
with non-string ground keys from complete heads available to the type checker.
Typing a namespace considers children contributed through numerically equal
keys. Numeric segments keep their written spelling during evaluation.

Default and else extensions use the rule registry when their handlers are
available. The current else interface yields values alone, so a conflict
cannot identify the selected else branch's source line through that interface.

The candidate lookup handles defined ground references and simple equality
guards on input and base data, including subscripts bound by scalar
assignments. Agreement is checked over the matching definitions. Other
indexable forms can still affect evaluation order.
[OPA v1.23.0 rule index](https://github.com/open-policy-agent/opa/blob/v1.23.0/v1/ast/index.go)

One evaluation-order difference remains in composition. The shared
`value(ruleSet, ctx)` interface resolves a dependency before returning,
while OPA can pass its first value to a caller and then check the remaining
values. A caller and its dependency can therefore report different conflict
paths.
[OPA v1.23.0 evaluation](https://github.com/open-policy-agent/opa/blob/v1.23.0/v1/topdown/eval.go)

The credited parser rejects consecutive bodies after one rule head and
classifies an intermediate literal collection key as a general reference
head. For example, `p[[1, 2]].a := 7` still reaches the general reference-head
stub on this base.
