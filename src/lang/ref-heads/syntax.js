import { defineSyntaxWrapper } from '../../core/registry.js';

function startsDottedRef(p, keyword) {
  const dot = p.peek();
  const name = p.peek(1);
  return dot.type === 'punct' && dot.value === '.' && dot.start === keyword.end
    && name.start === dot.end && (name.type === 'ident' || name.type === 'keyword');
}

function rewindKeyword(p) {
  const mark = p.mark();
  p.reset({ ...mark, pos: mark.pos - 1 });
}

function literalRef(parse) {
  return (p, keyword) => {
    if (!startsDottedRef(p, keyword)) return parse(p, keyword);
    rewindKeyword(p);
    // Reuse the expression parser with the dotted head classified as a name.
    keyword.type = 'ident';
    try {
      return p.parseLiteral();
    } finally {
      keyword.type = 'keyword';
    }
  };
}

function membershipRef(parse) {
  return (p, left, keyword) => {
    if (keyword.value !== 'in' || !startsDottedRef(p, keyword)) return parse(p, left, keyword);
    // Leave the ref head unread so the term parser can stop before it.
    rewindKeyword(p);
    keyword.type = 'ident';
    return left;
  };
}

for (const keyword of ['every', 'not', 'some']) defineSyntaxWrapper('literal', keyword, literalRef);
defineSyntaxWrapper('infix', 'in', membershipRef);
