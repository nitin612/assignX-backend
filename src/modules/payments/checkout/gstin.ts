import { BadRequestException } from '@nestjs/common';

/** 2-digit state code, 10-char PAN, entity number, "Z", check character. */
const GSTIN_PATTERN = /^(0[1-9]|[1-2][0-9]|3[0-9])[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const CODE_POINTS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** The official GSTIN check character: a mod-36 checksum over the first 14 characters. */
export function gstinCheckChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < first14.length; i++) {
    const value = CODE_POINTS.indexOf(first14[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(value / 36) + (value % 36);
  }
  return CODE_POINTS[(36 - (sum % 36)) % 36];
}

export function isValidGstin(gstin: string): boolean {
  return GSTIN_PATTERN.test(gstin) && gstinCheckChar(gstin.slice(0, 14)) === gstin[14];
}

/**
 * Trims, upper-cases and validates a GSTIN (format and check character). Empty/blank input means
 * "no GSTIN" and returns null; anything else that is not a valid GSTIN is a 400.
 */
export function normaliseAndValidateGstin(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const gstin = raw.trim().toUpperCase();
  if (gstin === '') return null;
  if (!isValidGstin(gstin)) {
    throw new BadRequestException('businessGstin is not a valid GSTIN');
  }
  return gstin;
}
