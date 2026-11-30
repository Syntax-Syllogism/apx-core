import { ApxError } from './errors.js';

// XML 1.0 character data permits tabs, line breaks, and Unicode scalar values in these ranges.
// eslint-disable-next-line no-control-regex
const invalidXmlCharacter = /[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;

export const escapeXml = (value: string): string => {
  if (invalidXmlCharacter.test(value)) {
    throw new ApxError('invalid-xml-value', 'XML value contains a character forbidden by XML 1.0.', { value });
  }
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
};
