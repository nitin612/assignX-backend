/**
 * Field names that must never be written into audit rows or outbox payloads (spec §12.2, §12.3,
 * rules M11 and the Definition of Done: no secrets, card data, bank/UPI details, PAN or PII).
 *
 * Matching is on the key name, case-insensitive, ignoring `_` and `-`, so `payout_details_encrypted`,
 * `payoutDetailsEncrypted` and `PAYOUT-DETAILS-ENCRYPTED` are all caught.
 */
const SENSITIVE_KEY_PATTERNS: RegExp[] = [
  /password/,
  /secret/,
  /token/,
  /apikey/,
  /authorization/,
  /signature/,
  /encrypted/,
  /cardnumber|^card$|cvv|expiry/,
  /accountnumber|^account$|ifsc|^vpa$|upiid|bankdetails|payoutdetails/,
  /^pan$|pannumber|aadhaar/,
  /email/,
  /phone|contact|mobile/,
];

export function normalizeKey(key: string): string {
  return key.replace(/[_-]/g, '').toLowerCase();
}

export function isSensitiveKey(key: string): boolean {
  const k = normalizeKey(key);
  return SENSITIVE_KEY_PATTERNS.some((pattern) => pattern.test(k));
}

/**
 * Converts a value into plain JSON that Postgres `jsonb` accepts:
 * BigInt → string, Date → ISO string, Prisma.Decimal (anything with toFixed + d/e/s fields) →
 * string, undefined → dropped. Sensitive keys are either redacted or rejected.
 */
export function toSafeJson(
  value: unknown,
  mode: 'redact' | 'reject',
  path = '$',
  seen: WeakSet<object> = new WeakSet(),
): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new SensitiveDataError(`${path} is not a finite number`);
    return value;
  }
  if (typeof value === 'bigint') return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== 'object') {
    throw new SensitiveDataError(`${path} has an unsupported type (${typeof value})`);
  }
  if (isDecimalLike(value)) return String(value);
  if (seen.has(value)) throw new SensitiveDataError(`${path} contains a circular reference`);
  seen.add(value);

  try {
    return Array.isArray(value)
      ? value.map((item, i) => toSafeJson(item, mode, `${path}[${i}]`, seen))
      : toSafeObject(value as Record<string, unknown>, mode, path, seen);
  } finally {
    // Only the current path is tracked: the same object used twice side by side is fine.
    seen.delete(value);
  }
}

function toSafeObject(
  value: Record<string, unknown>,
  mode: 'redact' | 'reject',
  path: string,
  seen: WeakSet<object>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (child === undefined) continue;
    if (isSensitiveKey(key)) {
      if (mode === 'reject') {
        throw new SensitiveDataError(`${path}.${key} looks like sensitive data and is not allowed`);
      }
      out[key] = '[REDACTED]';
      continue;
    }
    out[key] = toSafeJson(child, mode, `${path}.${key}`, seen);
  }
  return out;
}

/** Prisma.Decimal (decimal.js) instances: keep their exact text instead of a float. */
function isDecimalLike(value: object): boolean {
  const v = value as Record<string, unknown>;
  return typeof v.toFixed === 'function' && 'd' in v && 'e' in v && 's' in v;
}

export class SensitiveDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SensitiveDataError';
  }
}
