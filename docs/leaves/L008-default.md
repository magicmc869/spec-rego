# L008-default

The default rule registry entry evaluates the fallback head in a fresh
environment. A head with no explicit value returns `true`. Complete rules
call the entry once their regular definitions are exhausted. A defined
`false` or `null` from a regular definition takes precedence, and conflicts
propagate to the caller.

On the credited G01 evaluator, the call extension tries the regular function
for each evaluated input tuple. If the call yields no result, it evaluates
the default and applies the same output argument matching used by G01.
An undefined input yields no tuple. A function evaluator registered by L011
can call the same default entry after evaluating its regular definitions.

The credited function evaluator considers the first regular definition and
does not share results across calls with the same input. This limits
composition with multiple definitions and repeated calls with different
output constraints.
