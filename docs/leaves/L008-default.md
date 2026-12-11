# L008-default

The default rule registry entry evaluates the fallback head in a fresh
environment. A head with no explicit value returns `true`. Complete rules
call the entry once their regular definitions are exhausted. A defined
`false` or `null` from a regular definition takes precedence, and conflicts
propagate to the caller. Fallbacks can contain nested collections, including
compound members of sets. Reference checking recognizes lookups supported by
a literal fallback.

Default function arguments must be distinct variables. Each wildcard is
independent. A default head with empty parentheses denotes a complete
document.

The credited G01 call extension evaluates input arguments and computed output
operands before trying a definition. On a cache miss it tries the default
when the regular definition produces no matching result. It caches the first
successful result by function and input tuple for that evaluation context.
Subsequent calls check their output against the cached value. G01 supplies
the first regular definition. L011 handles dispatch across regular
definitions and calls the default registry entry for its fallback.
