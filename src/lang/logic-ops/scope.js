import { collectBodyLocals } from '../../compiler/modules/resolve.js';
import { Env } from '../../core/env.js';

export function scopeFor(body, env) {
  const locals = new Set();
  collectBodyLocals(body, locals);
  if (locals.size === 0) return env;
  let inner = Env.of(env.ctx);
  for (const name of env.names().reverse()) {
    if (!locals.has(name)) inner = inner.bind(name, env.lookup(name));
  }
  return inner;
}
