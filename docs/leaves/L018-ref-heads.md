# L018 general reference heads

A rule such as `p[k].status := input.rows[k].status` contributes a value at a
path. A `contains` head contributes one member to a set at its path. At a
prefix with dynamic heads, ground descendant rules contribute to the same
object. A branch created while assembling a path is tracked separately from
an object assigned as a rule value. Incompatible writes raise
`eval_conflict_error` with the message `object keys must be unique`.

A lookup with a ground first suffix segment constrains the matching head
segments before assembling the result. A first suffix segment that is a free
variable uses the full document cache. Successful scoped lookups can reuse a
cached enclosing value, including its original numeric spelling.

The leaf extends the credited module stage and reference evaluator. The
module extension exposes computed head terms to the compiler as assignments,
then indexes the compiled heads. A document adapter lets the credited
evaluator include reference heads when it materializes a package. The
reference extension uses the index for scoped lookups and delegates
value traversal to the shared evaluator.

The syntax extension recognizes dotted `every`, `not`, `some`, and
`in` names at the registered literal and membership handlers. A name
must touch the dot on both sides, as in `not.results`. Ordinary uses of
these keywords still go through their registered parsers.
