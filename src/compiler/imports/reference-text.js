import { refPathText } from '../../core/text.js';

function segmentText(segment) {
  if (segment.kind !== 'Scalar') return `[${segment.text}]`;
  const { value } = segment;
  const suffix = refPathText([value]).slice('data'.length);
  // OPA uses Go quoting for the whole string if it contains a backslash or
  // control character. Otherwise it wraps a bracket key verbatim in quotes.
  if (typeof value === 'string' && suffix.startsWith('[') && !/[\\\p{Cc}]/u.test(value)) {
    return `["${value}"]`;
  }
  return suffix;
}

export function referenceText({ head, path }) {
  return head.name + path.map(segmentText).join('');
}
