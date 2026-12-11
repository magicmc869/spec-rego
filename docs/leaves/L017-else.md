# L017-else

A complete rule or function may have several independent definitions. Within
each definition, the first branch that produces a value wins. The evaluator
tries each branch in a fresh environment and matches the function parameters
again. A defined value of `false` or `null` wins the branch. A body that holds
with an undefined head still allows fallback. The rule's default applies after
all definitions are undefined. An explicit function output constrains each
branch before the evaluator decides whether to try the next branch.

The complete-rule and function evaluators delegate rule sets with an `else`
chain through the registry. Conflict diagnostics report the source line of each
branch that produced a value. The `ruleOf('else').values(rule, env, args)`
entry evaluates a single chain.
