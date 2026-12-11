# Plain `some` declarations

`some x, y` introduces body-local variables. Each variable must be used.
A reference, assignment, or declaration of the same name earlier in the body
makes a subsequent declaration an error. Each `_` gets a fresh name.

The compiler checks declarations before resolving document references. It gives
locals that shadow `data` or `input` private names during compilation, so document
lookup and recursion checks treat them as variables. Query evaluation exposes
their source names in bindings. Rule evaluation uses the names from L012's
locals stage.

A plain declaration contributes no expression to a query result. A reference
such as `input[i]` can bind a declared key before a comparison reads it, as in
`some i; i == input[i]`. Query capture also includes keys bound through a
`with` replacement. The parser delegates membership declarations to the
`some in` syntax.
