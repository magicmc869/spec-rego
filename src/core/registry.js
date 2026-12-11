// The tables that make the design table-driven (DESIGN.md "The registry"). Each leaf's module fills its own entries as
// it loads (src/modules.js loads every one), and the lexer, the parser, the compiler and the evaluator read them, so a
// leaf's pull request replaces its own files and touches no other leaf's. A key is defined once: a second definition
// is a wiring bug and throws as the module loads.
//
//   lexeme    a character the lexer core does not know ('$') -> lex(scanner) -> token
//   syntax    table 'term' | 'comprehension' | 'literal' | 'infix' | 'logic', key -> parse(p, ...) -> node
//   node      AST kind -> evaluate(node, env) -> iterable (DESIGN.md "Evaluation")
//   match     term kind -> match(term, value, env) -> iterable of Env
//   special   builtin name -> evaluate(call, env) -> iterable of Env (a builtin that binds variables)
//   builtin   builtin name -> {fn} | {relation} (DESIGN.md "Builtins")
//   call      builtin name -> evaluate(call, env) -> iterable of [value, env]
//   rule      rule kind -> the evaluator of a rule set of that kind (DESIGN.md "Rules")
//   hook      named callback invoked by the core
//   stage     compile stage name (STAGES, in the order core/compile.js runs them) -> stage(program)

import { catalogueEntry } from './catalogue.js';
import { InternalError } from './errors.js';
import { holds } from './value.js';

const SYNTAX_TABLES = ['term', 'comprehension', 'literal', 'infix', 'logic'];
const HOOKS = ['extent', 'merge', 'with-function', 'some-declarations'];

/** The compile stages, in the order core/compile.js runs them (DESIGN.md "Compile stages"). */
export const STAGES = Object.freeze([
  'imports', 'modules', 'locals', 'declarations', 'annotations', 'conflicts', 'functions', 'safety', 'recursion', 'types',
  'lower-some-in', 'lower-partial-set-rules',
]);
const TABLES = ['lexeme', ...SYNTAX_TABLES, 'node', 'match', 'special', 'builtin', 'call', 'rule', 'hook', 'stage'];
const tables = new Map(TABLES.map((t) => [t, new Map()]));

function define(table, key, entry) {
  const map = tables.get(table);
  if (map === undefined) throw new InternalError(`no registry table ${table}`);
  if (map.has(key)) throw new InternalError(`${table} ${key} is defined twice`);
  const callable = typeof entry === 'function' || (entry !== null && typeof entry === 'object');
  if (!callable) throw new InternalError(`${table} ${key}: not a function`);
  map.set(key, entry);
}

const read = (table, key) => tables.get(table).get(key);

/** Registers the lexer of tokens that start with the character `ch`. */
export function defineLexeme(ch, lex) {
  if (typeof ch !== 'string' || ch.length !== 1) throw new InternalError(`lexeme ${ch}: one character`);
  define('lexeme', ch, lex);
}

/** The lexer of tokens starting with `ch`, or undefined. */
export const lexemeOf = (ch) => read('lexeme', ch);

/** Registers a parse function: `table` one of term, comprehension, literal, infix, logic. */
export function defineSyntax(table, key, parse) {
  if (!SYNTAX_TABLES.includes(table)) throw new InternalError(`no syntax table ${table}`);
  define(table, key, parse);
}

/** The parse function under `key` in `table`, or undefined. */
export const syntaxOf = (table, key) => read(table, key);

/** Registers the evaluator of AST nodes of `kind`. */
export const defineNode = (kind, evaluate) => define('node', kind, evaluate);

/** The evaluator of `kind`, or undefined. */
export const nodeOf = (kind) => read('node', kind);

/** Extends an existing node evaluator, with the original available to the wrapper. */
export function extendNode(kind, wrap) {
  const original = nodeOf(kind);
  if (original === undefined) throw new InternalError(`no node ${kind} to extend`);
  tables.get('node').set(kind, wrap(original));
}

/** Registers the matcher of terms of `kind` against a known value. */
export const defineMatch = (kind, match) => define('match', kind, match);

/** The matcher of `kind`, or undefined (core/eval.js match() then evaluates the term and compares). */
export const matchOf = (kind) => read('match', kind);

function catalogued(name) {
  if (catalogueEntry(name) === undefined) throw new InternalError(`builtin ${name} is not in the catalogue`);
}

/** Registers the evaluator of the builtin `name` as a special: it binds variables, so it sees the call's terms. */
export function defineSpecial(name, evaluate) {
  catalogued(name);
  if (read('builtin', name) !== undefined) throw new InternalError(`builtin ${name} is defined twice`);
  define('special', name, evaluate);
}

/** The special evaluator of the builtin `name`, or undefined. */
export const specialOf = (name) => read('special', name);

/** Registers the implementation of the builtin `name`: {fn} (a value function) or {relation} (a generator). */
export function defineBuiltin(name, impl) {
  catalogued(name);
  const forms = ['fn', 'relation'].filter((k) => impl?.[k] !== undefined);
  if (forms.length !== 1) throw new InternalError(`builtin ${name} needs exactly one of fn, relation`);
  if (read('special', name) !== undefined) throw new InternalError(`builtin ${name} is defined twice`);
  define('builtin', name, Object.freeze({ ...impl }));
}

/** The implementation of the builtin `name`, or undefined. */
export const builtinOf = (name) => read('builtin', name);

function registeredCall(term) {
  if (term.kind === 'Call' && term.target?.kind === 'builtin') return read('call', term.target.name);
  return undefined;
}

/** Registers a value-producing evaluator for calls of the builtin `name`. */
export function defineCall(name, evaluate) {
  catalogued(name);
  const first = tables.get('call').size === 0;
  define('call', name, evaluate);
  if (!first) return;
  extendNode('Call', (run) => (call, env) => (registeredCall(call) ?? run)(call, env));
  extendNode('Expr', (run) => function* (expr, env) {
    const registered = registeredCall(expr.term);
    if (registered === undefined) {
      yield* run(expr, env);
      return;
    }
    for (const [value, bound] of registered(expr.term, env)) if (holds(value)) yield bound;
  });
}

/** Registers the evaluator of rule sets of `kind`. */
export const defineRule = (kind, evaluator) => define('rule', kind, evaluator);

/** The evaluator of rule sets of `kind`, or undefined. */
export const ruleOf = (kind) => read('rule', kind);

/** Registers the hook `name`. */
export function defineHook(name, fn) {
  if (!HOOKS.includes(name)) throw new InternalError(`no hook ${name}`);
  define('hook', name, fn);
}

/** The hook `name`, or undefined. */
export const hookOf = (name) => read('hook', name);

/** Registers the compile stage `name`, a name of STAGES. */
export function defineStage(name, stage) {
  if (!STAGES.includes(name)) throw new InternalError(`no compile stage ${name}`);
  define('stage', name, stage);
}

/** The compile stage `name`, or undefined. */
export const stageOf = (name) => read('stage', name);

/** Every entry of every table, as [table, key, entry], in table order then registration order. */
export function registryEntries() {
  return TABLES.flatMap((t) => [...tables.get(t)].map(([key, entry]) => [t, key, entry]));
}
