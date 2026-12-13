# Template strings

The lexer emits one template token. It scans quoted or raw text and tracks
nested braces, strings, comments, and templates to find each expression's
closing brace. The term parser parses each hole as one expression and keeps
it in the `Template` AST for name resolution and local-variable rewriting.

A hole is evaluated in the surrounding environment and produces a single
rendered value. Strings are inserted as-is, composite values use Rego text,
and a hole with no value renders as `<undefined>`. A hole with `with`
modifiers uses an equality capture so that false values survive evaluation
under the replacement context. The internal builtin also accepts direct
calls with an array of primitives or sets of candidate values.

The compiler moves template patterns in function arguments into equality
constraints evaluated after the body binds their variables. The `templates`
stage validates interpolation-specific variable and call restrictions after
name resolution. The runtime applies successive document replacements in
order and restores the caller's context.

When the registered comprehension parser is a stub, templates and their
enclosing source can use a fallback that supplies comprehension terms to
the credited compiler. General body reordering belongs to L031.

Behavior checked against OPA v1.23.0.
[Parser](https://github.com/open-policy-agent/opa/blob/v1.23.0/v1/ast/parser.go),
[compiler](https://github.com/open-policy-agent/opa/blob/v1.23.0/v1/ast/compile.go),
[builtin](https://github.com/open-policy-agent/opa/blob/v1.23.0/v1/topdown/template_string.go).
