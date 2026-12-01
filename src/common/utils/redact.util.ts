/**
 * Masks secret-looking substrings in free text before it is logged.
 * Defence in depth: code must still never pass secrets to a logger.
 */
const PATTERNS: Array<[RegExp, string]> = [
  [/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]'],
  [/rzp_(test|live)_[A-Za-z0-9]+/g, 'rzp_$1_[REDACTED]'],
  [/(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s]+@/gi, '$1[REDACTED]@'],
  [/\b[a-f0-9]{64,}\b/gi, '[REDACTED_HEX]'],
  [
    /("?(?:password|secret|token|authorization|signature|api[_-]?key)[A-Za-z_]*"?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;}]+)/gi,
    '$1[REDACTED]',
  ],
];

export function redactSensitive(text: string): string {
  return PATTERNS.reduce((acc, [re, repl]) => acc.replace(re, repl), text);
}
