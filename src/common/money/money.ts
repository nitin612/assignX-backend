import { CurrencyCode, minorUnitExponent } from './currencies';

/**
 * Money primitives (PAY-02, spec §3 rules M1–M3).
 *
 * - Amounts are integer minor units (paise for INR) held in a JS `number` that must be a safe
 *   integer. All intermediate maths runs in `BigInt`, so nothing here divides a `number`.
 * - FX rates are decimals with up to 8 places (`Decimal(18,8)`), expressed as INR per 1 unit of
 *   the foreign currency. They are parsed into a scaled `BigInt`, never into a float.
 * - Rounding is half-up (half away from zero for negatives), applied once at the end.
 */

export class MoneyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MoneyError';
  }
}

/** Basis points in 100%. 30% = 3000 bps. */
export const BPS_DENOMINATOR = 10_000;

/** FX rates carry at most 8 decimal places (`Decimal(18,8)`). */
export const FX_RATE_SCALE = 8;
const FX_SCALE = 10n ** BigInt(FX_RATE_SCALE);
/** Decimal(18,8) leaves 10 digits before the decimal point. */
const FX_MAX_INTEGER_DIGITS = 10;

/** A rate as a plain decimal string ("105.23456789") or a Prisma.Decimal / decimal.js value. */
export type FxRateInput = string | { toFixed(decimalPlaces: number): string };

/** Throws unless `value` is a safe integer (optionally also >= 0). */
export function assertMinor(
  value: unknown,
  opts: { allowNegative?: boolean } = {},
): asserts value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new MoneyError('Amount must be a safe integer in minor units');
  }
  if (!opts.allowNegative && value < 0) {
    throw new MoneyError('Amount must not be negative');
  }
}

/** Converts a BigInt result back to a number, refusing anything outside the safe-integer range. */
export function toSafeNumber(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new MoneyError('Amount is outside the safe integer range');
  }
  return Number(value);
}

/**
 * Integer division `numerator / denominator` rounded half-up. For negative results it rounds
 * half away from zero, so `-2.5 → -3` mirrors `2.5 → 3` (a reversal is the exact negation of
 * the original entry).
 */
export function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) {
    throw new MoneyError('Division by zero');
  }
  const negative = numerator < 0n !== denominator < 0n;
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  const quotient = (n * 2n + d) / (d * 2n);
  return negative ? -quotient : quotient;
}

/**
 * Rounds `value` half-up to the nearest multiple of `step`. Used e.g. to round TDS to whole
 * rupees: `roundHalfUpTo(12_350n, 100n) === 12_400n`.
 */
export function roundHalfUpTo(value: bigint, step: bigint): bigint {
  if (step <= 0n) {
    throw new MoneyError('Rounding step must be positive');
  }
  return roundHalfUp(value, step) * step;
}

/** `amountMinor × bps / 10 000`, rounded half-up. E.g. 30% of ₹1 000.05: mulBps(100005, 3000) = 30002. */
export function mulBps(amountMinor: number, bps: number): number {
  assertMinor(amountMinor, { allowNegative: true });
  if (!Number.isSafeInteger(bps) || bps < 0) {
    throw new MoneyError('Basis points must be a non-negative integer');
  }
  return toSafeNumber(roundHalfUp(BigInt(amountMinor) * BigInt(bps), BigInt(BPS_DENOMINATOR)));
}

/**
 * Parses a decimal amount in major units ("1250.5", "-3", "0.05") into minor units without
 * touching floating point. Rejects more decimal places than the currency allows, exponents,
 * thousands separators and anything else that is not a plain decimal.
 */
export function toMinor(amount: string, currency: CurrencyCode): number {
  const exponent = minorUnitExponent(currency);
  const match = typeof amount === 'string' ? /^(-)?(\d+)(?:\.(\d+))?$/.exec(amount.trim()) : null;
  if (!match) {
    throw new MoneyError('Amount must be a plain decimal string');
  }
  const [, sign, whole, fraction = ''] = match;
  if (fraction.length > exponent) {
    throw new MoneyError(`${currency} amounts allow at most ${exponent} decimal places`);
  }
  const minor = BigInt(whole + fraction.padEnd(exponent, '0'));
  return toSafeNumber(sign ? -minor : minor);
}

/** Formats minor units as a plain decimal string in major units: fromMinor(125050, 'INR') = "1250.50". */
export function fromMinor(amountMinor: number, currency: CurrencyCode): string {
  const exponent = minorUnitExponent(currency);
  assertMinor(amountMinor, { allowNegative: true });
  const negative = amountMinor < 0;
  const digits = String(Math.abs(amountMinor)).padStart(exponent + 1, '0');
  const whole = digits.slice(0, digits.length - exponent);
  const fraction = digits.slice(digits.length - exponent);
  // filter() drops the empty fraction of a zero-exponent currency, so no trailing ".".
  return (negative ? '-' : '') + [whole, fraction].filter(Boolean).join('.');
}

/**
 * Parses an FX rate into an integer scaled by 10^8 ("105.5" → 10_550_000_000n).
 * Accepts at most 8 decimal places and 10 integer digits, matching `Decimal(18,8)`; must be > 0.
 */
export function parseFxRate(rate: FxRateInput): bigint {
  const text =
    typeof rate === 'string'
      ? rate.trim()
      : rate !== null && typeof rate === 'object' && typeof rate.toFixed === 'function'
        ? rate.toFixed(FX_RATE_SCALE)
        : null;
  const match = text === null ? null : /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) {
    throw new MoneyError('FX rate must be a positive decimal');
  }
  const [, whole, fraction = ''] = match;
  if (fraction.length > FX_RATE_SCALE) {
    throw new MoneyError(`FX rate allows at most ${FX_RATE_SCALE} decimal places`);
  }
  if (whole.replace(/^0+(?=\d)/, '').length > FX_MAX_INTEGER_DIGITS) {
    throw new MoneyError('FX rate is too large');
  }
  const scaled = BigInt(whole + fraction.padEnd(FX_RATE_SCALE, '0'));
  if (scaled === 0n) {
    throw new MoneyError('FX rate must be greater than zero');
  }
  return scaled;
}

/**
 * Converts `amountMinor` of `from` into minor units of `to` using `fxRate` = units of `to` per
 * 1 unit of `from` (spec M3: INR per 1 foreign unit). Rounded half-up once, at the end.
 *
 *   convertMinor(1999, 'GBP', '105.23456789')  // £19.99 → 210_364 paise (₹2 103.64)
 *
 * Same-currency conversion only accepts a rate of exactly 1, to surface a mixed-up rate.
 */
export function convertMinor(
  amountMinor: number,
  from: CurrencyCode,
  fxRate: FxRateInput,
  to: CurrencyCode = 'INR',
): number {
  assertMinor(amountMinor, { allowNegative: true });
  const fromExponent = minorUnitExponent(from);
  const toExponent = minorUnitExponent(to);
  const scaledRate = parseFxRate(fxRate);

  if (from === to) {
    if (scaledRate !== FX_SCALE) {
      throw new MoneyError('Same-currency conversion requires an FX rate of 1');
    }
    return amountMinor;
  }

  const numerator = BigInt(amountMinor) * scaledRate * 10n ** BigInt(toExponent);
  const denominator = FX_SCALE * 10n ** BigInt(fromExponent);
  return toSafeNumber(roundHalfUp(numerator, denominator));
}
