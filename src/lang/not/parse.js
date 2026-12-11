import { CODES } from '../../core/errors.js';

const featuresByParser = new WeakMap();
const negationFeatures = ['not', 'and', 'or'];

function importedFeatures(p) {
  const cached = featuresByParser.get(p);
  if (cached !== undefined) return cached;
  const features = new Set(p.logic);
  for (let index = 0; index < p.pos; index += 1) {
    if (p.tokens[index].type !== 'keyword' || p.tokens[index].value !== 'import') continue;
    const [, head, dot, part, next, name] = p.tokens.slice(index, index + 6);
    if (dot?.value !== '.') continue;
    if (head.value === 'rego' && part.value === 'v2') {
      for (const feature of negationFeatures) features.add(feature);
    } else if (head.value === 'future' && part.value === 'keywords') {
      if (next?.value === '.') {
        if (negationFeatures.includes(name?.value)) features.add(name.value);
      } else if (next?.value !== '[') {
        for (const feature of negationFeatures) features.add(feature);
      }
    }
  }
  featuresByParser.set(p, features);
  return features;
}

// Leave operators after the entire negated literal for the surrounding parser.
function plainLiteral(p) {
  const logic = p.logic;
  p.logic = new Set();
  try {
    return p.parseLiteral();
  } finally {
    p.logic = logic;
  }
}

function group(kind, left, right, text) {
  return { kind, left, right, text, negated: false, with: [], inNegationGroup: true };
}

function block(p, features) {
  const open = p.expect('{');
  if (p.at('}')) p.fail('found empty body');
  const body = [];
  for (;;) {
    body.push(logicalExpression(p, features));
    if (p.accept('}')) return group('And', body, [], p.text(open));
    if (!p.accept(';') && !p.peek().nl) p.fail('expected ";" or newline between expressions');
  }
}

function logicalOperand(p, features) {
  if (!p.at('(')) return plainLiteral(p);
  const mark = p.mark();
  try {
    return plainLiteral(p);
  } catch (error) {
    if (error?.code !== CODES.parse || features.size === 0) throw error;
    p.reset(mark);
    const open = p.expect('(');
    const literal = logicalExpression(p, features);
    if (!(literal.inNegationGroup || literal.negated && features.has('not'))) throw error;
    p.expect(')');
    return { ...literal, text: p.text(open) };
  }
}

function logicPower(token, features) {
  if (token.type !== 'ident' || !features.has(token.value)) return 0;
  return token.value === 'and' ? 2 : token.value === 'or' ? 1 : 0;
}

function followedByLogic(p, features) {
  let depth = 0;
  for (let offset = 0; ; offset += 1) {
    const token = p.peek(offset);
    if (token.type === 'eof') return false;
    if (token.type !== 'punct') continue;
    if (token.value === '{') depth += 1;
    if (token.value === '}') {
      depth -= 1;
      if (depth === 0) return logicPower(p.peek(offset + 1), features) > 0;
    }
  }
}

function logicalExpression(p, features, minimum = 1, afterOperator = false) {
  const start = p.peek();
  const isBlock = p.at('{') && (afterOperator || followedByLogic(p, features));
  let left = isBlock ? block(p, features) : logicalOperand(p, features);
  for (;;) {
    const token = p.peek();
    const power = logicPower(token, features);
    if (power < minimum) return left;
    p.next();
    const right = logicalExpression(p, features, power + 1, true);
    left = group(token.value === 'and' ? 'And' : 'Or', [left], [right], p.text(start));
  }
}

export function parseNot(p, token) {
  if (p.at('not') || p.at('some') || p.at('every')) p.fail('expected an expression after not');
  const features = importedFeatures(p);
  const operand = p.at('{') && features.has('not') ? block(p, features) : logicalOperand(p, features);
  const literal = operand.negated ? group('And', [operand], [], operand.text) : operand;
  return { ...literal, text: p.text(token), negated: true };
}
