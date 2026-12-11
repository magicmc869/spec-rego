# L007-complete

Each definition runs with empty local bindings. A satisfied body supplies
bindings to the head. The first defined head value keeps its original numeric
spelling, and later values are compared using Rego equality. The context
cache stores resolved values and undefined results by rule set.

A conflict lists the first value and the first unequal value from each
definition, up to ten entries. The diagnostic uses the rule's qualified path
and original module line. [OPA v1.23.0 conflict collection](https://github.com/open-policy-agent/opa/blob/v1.23.0/v1/topdown/conflicts.go)

The credited G01 evaluator reads rule values through its own dependency
trampoline. This leaf wraps data-reference evaluation and supplies it with a
private tree whose complete nodes delegate to the registered evaluator.
Compilation and base-document conflict checks retain the original rule tree
and parsed rules. The modules-stage wrapper reruns rejected reference checks
with non-string ground keys from complete heads available to the type checker.
Numeric segments keep their written spelling during evaluation.

Default and else extensions use the rule registry when their handlers are
available. The current else interface yields values alone, so a conflict
cannot identify the selected else branch's source line through that interface.

Two evaluation-order differences remain in composition. The shared
`value(ruleSet, ctx)` interface resolves a dependency before returning,
while OPA can pass its first value to a caller and then check the remaining
values. A caller and its dependency can therefore report different conflict
paths. OPA's rule index can also drop an ineligible definition before checking
whether the remaining heads agree, which can skip later body errors.
[OPA v1.23.0 evaluation](https://github.com/open-policy-agent/opa/blob/v1.23.0/v1/topdown/eval.go)
[OPA v1.23.0 rule index](https://github.com/open-policy-agent/opa/blob/v1.23.0/v1/ast/index.go)

The credited parser rejects consecutive bodies after one rule head and
classifies an intermediate literal collection key as a general reference
head. For example, `p[[1, 2]].a := 7` still reaches the general reference-head
stub on this base.
