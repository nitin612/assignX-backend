/**
 * Supported currencies and their minor-unit exponent (PAY-02, spec §3).
 *
 * Every exponent is 2 today, but money maths always reads it from this table so that adding a
 * currency with a different exponent (e.g. JPY = 0, KWD = 3) cannot silently break conversions.
 * Keep this list in step with the Prisma `CurrencyCode` enum.
 */
export const CURRENCIES = {
  INR: { exponent: 2 },
  USD: { exponent: 2 },
  GBP: { exponent: 2 },
  AUD: { exponent: 2 },
  EUR: { exponent: 2 },
  AED: { exponent: 2 },
  CAD: { exponent: 2 },
} as const;

export type CurrencyCode = keyof typeof CURRENCIES;

/** Settlement currency. Doer payouts and ledger INR equivalents are always in INR paise. */
export const SETTLEMENT_CURRENCY: CurrencyCode = 'INR';

export const CURRENCY_CODES = Object.keys(CURRENCIES) as CurrencyCode[];

export function isCurrency(value: unknown): value is CurrencyCode {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(CURRENCIES, value);
}

/** Throws for anything that is not a supported currency code (case-sensitive: 'inr' is rejected). */
export function assertCurrency(value: unknown): asserts value is CurrencyCode {
  if (!isCurrency(value)) {
    throw new UnsupportedCurrencyError(value);
  }
}

/** Number of decimal places of the currency's minor unit (INR: 2, so ₹1 = 100 paise). */
export function minorUnitExponent(currency: CurrencyCode): number {
  assertCurrency(currency);
  return CURRENCIES[currency].exponent;
}

export class UnsupportedCurrencyError extends Error {
  constructor(value: unknown) {
    // Only echo short strings; never dump arbitrary input into an error message.
    const shown = typeof value === 'string' && value.length <= 8 ? `"${value}"` : typeof value;
    super(`Unsupported currency: ${shown}`);
    this.name = 'UnsupportedCurrencyError';
  }
}
