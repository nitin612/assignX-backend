import { createHmac, timingSafeEqual } from 'crypto';

/**
 * HMAC and constant-time comparison helpers (PAY-02). Used for Razorpay webhook/checkout
 * signatures (PAY-04/08/11) and for peppered hashing of bank identifiers (PAY-17).
 */

/** Lowercase hex HMAC-SHA256 of `data` under `secret`. */
export function hmacSha256Hex(secret: string | Buffer, data: string | Buffer): string {
  return createHmac('sha256', secret).update(data).digest('hex');
}

/**
 * Constant-time compare of a signature someone sent us (`actual`) against the digest we computed
 * (`expectedHex`, lowercase hex). Returns false, never throws, for a wrong type, wrong length,
 * uppercase or non-hex input, so callers can treat any malformed signature as "invalid".
 */
export function safeEqualHex(expectedHex: string, actual: unknown): boolean {
  if (
    typeof actual !== 'string' ||
    !/^[0-9a-f]+$/.test(actual) ||
    actual.length !== expectedHex.length
  ) {
    return false;
  }
  return timingSafeEqual(Buffer.from(expectedHex, 'hex'), Buffer.from(actual, 'hex'));
}

/** Minimum pepper length, matching PAYMENTS_HMAC_PEPPER validation in env.validation.ts. */
export const MIN_PEPPER_BYTES = 32;

/** Decodes the base64 PAYMENTS_HMAC_PEPPER and checks it is at least 32 bytes. */
export function loadPepper(base64: string | undefined): Buffer {
  const pepper = typeof base64 === 'string' ? Buffer.from(base64, 'base64') : Buffer.alloc(0);
  if (pepper.length < MIN_PEPPER_BYTES) {
    throw new Error(`HMAC pepper must be base64 and decode to at least ${MIN_PEPPER_BYTES} bytes`);
  }
  return pepper;
}

/**
 * Normalises an identifier so trivially different spellings hash the same: trims, removes all
 * whitespace and lowercases. Bank account numbers, IFSC codes and UPI IDs are all case-insensitive.
 */
export function normalizeIdentifier(value: string): string {
  return value.replace(/\s+/g, '').toLowerCase();
}

/**
 * Peppered HMAC-SHA256 of an identifier such as "<ifsc>:<account number>" or a UPI ID.
 *
 * Lets the Ban flow ask "has this bank account been used by a banned doer?" without storing the
 * number in readable form. A plain SHA-256 would not do: account numbers are short enough to
 * brute-force, but without the secret pepper the hash cannot be reversed or recomputed.
 */
export function hashIdentifier(pepper: Buffer, value: string): string {
  if (pepper.length < MIN_PEPPER_BYTES) {
    throw new Error(`HMAC pepper must be at least ${MIN_PEPPER_BYTES} bytes`);
  }
  const normalized = typeof value === 'string' ? normalizeIdentifier(value) : '';
  if (!normalized) {
    throw new Error('Identifier to hash must be a non-empty string');
  }
  return hmacSha256Hex(pepper, normalized);
}
