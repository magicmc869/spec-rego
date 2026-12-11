import { formatArgument, formatType, goArgument } from './argument.js';

const MAX_FIELD = 1_000_000;
const DIGIT = /^[0-9]$/;

function readNumber(pattern, pos, end) {
  let number;
  while (pos < end && DIGIT.test(pattern[pos])) {
    const digits = number ?? 0;
    if (digits > MAX_FIELD) return [undefined, end];
    number = digits * 10 + Number(pattern[pos]);
    pos += 1;
  }
  return [number, pos];
}

function readIndex(state) {
  const { pattern, pos, args } = state;
  if (pattern[pos] !== '[') return false;
  state.reordered = true;
  const close = pattern.indexOf(']', pos + 1);
  const [index, next] = close < 0 ? [] : readNumber(pattern, pos + 1, close);
  const valid = index !== undefined && next === close;
  state.pos = valid || close >= 0 && pattern.length - pos >= 3 ? close + 1 : pos + 1;
  if (valid && index > 0 && index <= args.length) state.arg = index - 1;
  else state.badIndex = true;
  return valid;
}

function starArgument(state) {
  state.pos += 1;
  if (state.arg >= state.args.length) return undefined;
  const arg = state.args[state.arg++];
  if (typeof arg !== 'bigint' || arg < -MAX_FIELD || arg > MAX_FIELD) return undefined;
  return Number(arg);
}

function readFlags(state) {
  const { pattern, pos } = state;
  const flags = /^[#+ 0-]*/.exec(pattern.slice(pos))[0];
  state.pos += flags.length;
  return {
    sharp: flags.includes('#'), plus: flags.includes('+'), space: flags.includes(' '),
    zero: flags.includes('0'), left: flags.includes('-'),
  };
}

function readWidth(state, spec, afterIndex) {
  if (state.pattern[state.pos] === '*') {
    const width = starArgument(state);
    if (width === undefined) state.output.push('%!(BADWIDTH)');
    else if (width < 0) {
      spec.width = -width;
      spec.left = true;
      spec.zero = false;
    } else spec.width = width;
    return false;
  }
  [spec.width, state.pos] = readNumber(state.pattern, state.pos, state.pattern.length);
  if (afterIndex && spec.width !== undefined) state.badIndex = true;
  return afterIndex;
}

function readPrecision(state, spec, afterIndex) {
  const { pattern, pos } = state;
  if (pattern[pos] !== '.' || pos + 1 === pattern.length) return afterIndex;
  state.pos += 1;
  if (afterIndex) state.badIndex = true;
  const indexed = readIndex(state);
  if (pattern[state.pos] === '*') {
    const precision = starArgument(state);
    if (precision === undefined || precision < 0) state.output.push('%!(BADPREC)');
    else spec.precision = precision;
    return false;
  }
  [spec.precision, state.pos] = readNumber(pattern, state.pos, pattern.length);
  spec.precision ??= 0;
  return indexed;
}

function readDirective(state) {
  state.badIndex = false;
  const spec = readFlags(state);
  let afterIndex = readIndex(state);
  afterIndex = readWidth(state, spec, afterIndex);
  afterIndex = readPrecision(state, spec, afterIndex);
  if (!afterIndex) readIndex(state);

  const point = state.pattern.codePointAt(state.pos);
  if (point === undefined) return '%!(NOVERB)';
  const verb = String.fromCodePoint(point);
  state.pos += verb.length;
  if (verb === '%') return '%';
  if (state.badIndex) return `%!${verb}(BADINDEX)`;
  if (state.arg >= state.args.length) return `%!${verb}(MISSING)`;
  return formatArgument(state.args[state.arg++], verb, spec);
}

export function format(pattern, values) {
  const args = values.map(goArgument);
  const output = [];
  const state = { pattern, args, output, pos: 0, arg: 0, reordered: false };
  while (state.pos < pattern.length) {
    const percent = pattern.indexOf('%', state.pos);
    if (percent === -1) {
      output.push(pattern.slice(state.pos));
      break;
    }
    output.push(pattern.slice(state.pos, percent));
    state.pos = percent + 1;
    output.push(readDirective(state));
  }
  if (!state.reordered && state.arg < args.length) {
    const extra = args.slice(state.arg).map((arg) => `${formatType(arg)}=${formatArgument(arg, 'v', {})}`);
    output.push(`%!(EXTRA ${extra.join(', ')})`);
  }
  return output.join('');
}
