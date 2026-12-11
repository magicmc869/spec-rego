# L011-functions

A call evaluates its input arguments in the caller's environment. Each
definition matches those values against its head patterns in a fresh environment
before evaluating its body and result. An explicit output can restrict the
candidate values before conflict detection and can bind variables in the
caller. Defined results are cached by rule set and tuple of input values.

The function rule evaluator is registered through the shared registry. L011
wraps the credited evaluator's Call entry to route user functions through that
registration. Default results and else chains use their respective rule
evaluators from L008 and L017 when those leaves are present.

A conflict includes the first value and the first differing value from each
definition, with up to ten values and their source locations. Diagnostic
evaluation uses a fresh cache and discards builtin errors raised during replay.
[OPA v1.23.0 conflict collection](https://github.com/open-policy-agent/opa/blob/v1.23.0/v1/topdown/conflicts.go)

L011 propagates output constraints through array items and through object keys
known before the body. Set-valued returns with deferred members can diverge
when the caller supplies a bound output. Nested conflict diagnostics also
depend on OPA's evaluation order.
[OPA v1.23.0 evaluation](https://github.com/open-policy-agent/opa/blob/v1.23.0/v1/topdown/eval.go)
