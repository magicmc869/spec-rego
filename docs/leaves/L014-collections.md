# L014 collections

The collection syntax handlers parse arrays, objects, sets, and `set()`. They
pass a comprehension separator to the registered comprehension handler. The
parser orders object keys and set items by term and coalesces equal terms. For
duplicate object keys, the first key and the last value are retained.

Collection evaluators use `evalArgs` to thread bindings through their elements
and yield one collection per successful combination. The shared value
constructors handle equality, ordering, and deduplication of evaluated values.
An undefined element leaves that combination without a result.

The credited evaluator intercepts `SetTerm` and drops arrays, objects, and sets
used as members. The `lower-set-terms` stage runs after validation and directs
those terms to the registered set evaluator through `RuntimeSetTerm`. Earlier
compiler stages see the original `SetTerm` and can inspect its items normally.
