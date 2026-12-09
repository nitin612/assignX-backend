import { BPS_DENOMINATOR, MoneyError, toSafeNumber } from '../../../common/money/money';

export interface CreditsApplicationInput {
  /** Quote total in the quote's own currency, minor units (e.g. cents / paise). */
  quoteMinor: number;
  /** The same quote's value in INR paise, fixed at quote time (FR-CR-003). */
  quoteInrPaise: number;
  /** Client's spendable credit balance, INR paise (1 credit = ₹1). */
  balancePaise: number;
  /** Maximum share of the quote credits may cover, in basis points (3000 = 30%). */
  capBps: number;
}

export interface CreditsApplication {
  /** Value of the credits applied, in the quote's currency (minor units). Reduces the amount payable. */
  creditsMinor: number;
  /** Exact INR paise to deduct from the credit balance for `creditsMinor`. */
  creditsPaise: number;
  /** What the client still pays through the gateway: quote − credits. */
  payableMinor: number;
}

function assertNonNegativeInt(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new MoneyError(`${name} must be a non-negative integer`);
  }
}

/**
 * The most credits a quote could ever take, ignoring the client's balance: `capBps` of the quote,
 * rounded down. Shown on the payment summary as "up to ₹X can be paid with credits".
 */
export function maxCreditsMinor(quoteMinor: number, capBps: number): number {
  assertNonNegativeInt(quoteMinor, 'quoteMinor');
  assertNonNegativeInt(capBps, 'capBps');
  if (capBps > BPS_DENOMINATOR) throw new MoneyError('capBps cannot exceed 10000 (100%)');
  return toSafeNumber((BigInt(quoteMinor) * BigInt(capBps)) / BigInt(BPS_DENOMINATOR));
}

/**
 * How many credits can be applied to a quote (spec §10.1, rule M12).
 *
 * The result is the smaller of (a) the cap, normally 30% of the quote, and (b) the whole credit
 * balance. Credits are held in INR but the quote may be in another currency, so the balance is
 * converted at the quote's own implied rate (`quoteMinor / quoteInrPaise`).
 *
 * Rounding always favours the platform and never lets credits exceed the rule:
 * - the cap and the balance→quote conversion round **down** (client never gets more than allowed);
 * - the conversion back to paise to deduct rounds **up** (we never deduct less than we granted),
 *   limited to the balance.
 *
 * All maths is BigInt so `quote × bps` cannot overflow 2^53. Pure function: no DB, no I/O.
 */
export function computeCreditsApplication(input: CreditsApplicationInput): CreditsApplication {
  const { quoteMinor, quoteInrPaise, balancePaise, capBps } = input;
  assertNonNegativeInt(quoteMinor, 'quoteMinor');
  assertNonNegativeInt(quoteInrPaise, 'quoteInrPaise');
  assertNonNegativeInt(balancePaise, 'balancePaise');
  assertNonNegativeInt(capBps, 'capBps');
  if (capBps > BPS_DENOMINATOR) throw new MoneyError('capBps cannot exceed 10000 (100%)');

  // No quote value, or nothing to spend: credits simply do not apply. (Also avoids dividing by 0.)
  if (quoteMinor === 0 || quoteInrPaise === 0 || balancePaise === 0 || capBps === 0) {
    return { creditsMinor: 0, creditsPaise: 0, payableMinor: quoteMinor };
  }

  const quote = BigInt(quoteMinor);
  const quoteInr = BigInt(quoteInrPaise);
  const balance = BigInt(balancePaise);

  const capMinor = (quote * BigInt(capBps)) / BigInt(BPS_DENOMINATOR);
  const balanceInQuoteMinor = (balance * quote) / quoteInr;
  const creditsMinor = capMinor < balanceInQuoteMinor ? capMinor : balanceInQuoteMinor;

  if (creditsMinor === 0n) return { creditsMinor: 0, creditsPaise: 0, payableMinor: quoteMinor };

  const creditsPaiseCeil = (creditsMinor * quoteInr + quote - 1n) / quote;
  const creditsPaise = creditsPaiseCeil < balance ? creditsPaiseCeil : balance;

  return {
    creditsMinor: toSafeNumber(creditsMinor),
    creditsPaise: toSafeNumber(creditsPaise),
    payableMinor: quoteMinor - toSafeNumber(creditsMinor),
  };
}
