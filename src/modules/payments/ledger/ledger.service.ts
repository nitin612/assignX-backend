import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { LedgerDirection, LedgerEntryType, LedgerTransaction, Prisma } from '@prisma/client';
import {
  assertCurrency,
  CurrencyCode,
  SETTLEMENT_CURRENCY,
} from '../../../common/money/currencies';
import {
  assertMinor,
  convertMinor,
  FX_RATE_SCALE,
  FxRateInput,
  MoneyError,
  parseFxRate,
} from '../../../common/money/money';
import { Actor, assertInTransaction, Tx } from './tx';

/**
 * Upper bound per ledger row. Mirrors the DB CHECK `transactions_amount_chk` (≤ 2 000 000 000
 * minor units, i.e. ₹2 crore) so a bad amount fails here with a clear message, not as a DB error.
 */
export const MAX_LEDGER_AMOUNT_MINOR = 2_000_000_000;
const MAX_MEMO_LENGTH = 500;

/**
 * Which way money moves for each entry type, from the company bank account's point of view.
 * Callers may omit `direction`; if they pass one it must match, so an entry can never be booked
 * the wrong way round.
 */
export const LEDGER_DIRECTIONS: Record<Exclude<LedgerEntryType, 'REVERSAL'>, LedgerDirection> = {
  CLIENT_PAYMENT: 'IN',
  GATEWAY_FEE: 'OUT',
  CREDIT_REDEMPTION: 'NONE',
  REFUND: 'OUT',
  CHARGEBACK: 'OUT',
  CHARGEBACK_FEE: 'OUT',
  DOER_PAYOUT: 'OUT',
  TDS_WITHHELD: 'NONE',
  RESERVE_HOLD: 'NONE',
  RESERVE_RELEASE: 'NONE',
  RESERVE_CONSUMED: 'NONE',
  REFERRAL_BONUS: 'OUT',
};

export type LedgerProvider = 'RAZORPAY' | 'RAZORPAYX' | 'INTERNAL';

export interface LedgerEntryInput {
  type: Exclude<LedgerEntryType, 'REVERSAL'>;
  /** Optional; derived from `type`. If given, it must match LEDGER_DIRECTIONS. */
  direction?: LedgerDirection;
  amountMinor: number;
  currency: CurrencyCode;
  /**
   * INR value in paise. For INR entries it is the amount itself (pass nothing, or the same value).
   * For other currencies it defaults to `convertMinor(amountMinor, currency, fxRate)`; pass it
   * explicitly when the provider reports the INR amount it actually settled.
   */
  inrEquivalentPaise?: number;
  /** Required for non-INR entries: INR per 1 unit of `currency`. Not allowed (other than 1) for INR. */
  fxRate?: FxRateInput;
  projectId?: string | null;
  userId?: string | null;
  provider?: LedgerProvider | null;
  /**
   * Provider id this entry comes from (pay_/rfnd_/pout_/disp_ …). `(type, providerRef)` is unique,
   * so a webhook delivered twice can never book the same money twice.
   */
  providerRef?: string | null;
  /** Who caused it; null/omitted = system (webhook, scheduled job). */
  actor?: Actor | null;
  memo?: string | null;
}

export class InvalidLedgerEntryError extends MoneyError {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidLedgerEntryError';
  }
}

/** The same `(type, providerRef)` is already booked: e.g. a replayed webhook. */
export class DuplicateLedgerEntryError extends ConflictException {
  constructor(
    readonly type: LedgerEntryType,
    readonly providerRef: string,
  ) {
    super(`Ledger entry ${type} for ${providerRef} already exists`);
    this.name = 'DuplicateLedgerEntryError';
  }
}

export class LedgerEntryAlreadyReversedError extends ConflictException {
  constructor(readonly entryId: string) {
    super(`Ledger entry ${entryId} has already been reversed`);
    this.name = 'LedgerEntryAlreadyReversedError';
  }
}

export class LedgerEntryNotFoundError extends NotFoundException {
  constructor(entryId: string) {
    super(`Ledger entry ${entryId} not found`);
    this.name = 'LedgerEntryNotFoundError';
  }
}

const FLIP: Record<LedgerDirection, LedgerDirection> = { IN: 'OUT', OUT: 'IN', NONE: 'NONE' };

/**
 * The append-only money ledger (`transactions` table, spec rule M9).
 *
 * Rows are never updated or deleted (a DB trigger enforces it). A mistake is corrected by
 * `reverse()`, which adds an equal and opposite REVERSAL row pointing at the original.
 * Both methods need a transaction client: the ledger row must commit or roll back together with
 * the state change it records.
 */
@Injectable()
export class LedgerService {
  async post(tx: Tx, entry: LedgerEntryInput): Promise<LedgerTransaction> {
    assertInTransaction(tx);
    const data = this.validate(entry);

    if (data.providerRef) {
      const existing = await tx.ledgerTransaction.findUnique({
        where: { type_providerRef: { type: data.type, providerRef: data.providerRef } },
        select: { id: true },
      });
      if (existing) throw new DuplicateLedgerEntryError(data.type, data.providerRef);
    }

    try {
      return await tx.ledgerTransaction.create({ data });
    } catch (err) {
      // Lost a race with a concurrent insert of the same (type, providerRef).
      if (isUniqueViolation(err) && data.providerRef) {
        throw new DuplicateLedgerEntryError(data.type, data.providerRef);
      }
      throw err;
    }
  }

  /**
   * Adds a REVERSAL row that cancels `entryId`: same amount, currency, FX and parties, opposite
   * direction. Each entry can be reversed once; a REVERSAL itself cannot be reversed (book a new
   * correct entry instead).
   */
  async reverse(
    tx: Tx,
    entryId: string,
    reason: string,
    actor: Actor | null = null,
  ): Promise<LedgerTransaction> {
    assertInTransaction(tx);
    const memo = cleanMemo(reason);
    if (!memo) throw new InvalidLedgerEntryError('A reversal needs a reason');

    const original = await tx.ledgerTransaction.findUnique({ where: { id: entryId } });
    if (!original) throw new LedgerEntryNotFoundError(entryId);
    if (original.type === 'REVERSAL') {
      throw new InvalidLedgerEntryError('A reversal cannot itself be reversed');
    }
    const already = await tx.ledgerTransaction.findUnique({
      where: { reversalOfId: entryId },
      select: { id: true },
    });
    if (already) throw new LedgerEntryAlreadyReversedError(entryId);

    try {
      return await tx.ledgerTransaction.create({
        data: {
          type: 'REVERSAL',
          direction: FLIP[original.direction],
          projectId: original.projectId,
          userId: original.userId,
          amountMinor: original.amountMinor,
          currency: original.currency,
          inrEquivalentPaise: original.inrEquivalentPaise,
          fxRate: original.fxRate,
          provider: original.provider,
          // The link to the original is reversalOfId (unique). Copying providerRef would collide
          // when two entries sharing one provider id (payment + its fee) are both reversed.
          providerRef: null,
          reversalOfId: original.id,
          actorId: actor?.id ?? null,
          actorRole: actor?.role ?? null,
          memo,
        },
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new LedgerEntryAlreadyReversedError(entryId);
      throw err;
    }
  }

  private validate(entry: LedgerEntryInput): Prisma.LedgerTransactionUncheckedCreateInput {
    const expected = LEDGER_DIRECTIONS[entry.type];
    if (!expected) {
      throw new InvalidLedgerEntryError(
        `Unknown or unsupported ledger entry type: ${String(entry.type)}`,
      );
    }
    if (entry.direction !== undefined && entry.direction !== expected) {
      throw new InvalidLedgerEntryError(`${entry.type} must be booked as ${expected}`);
    }

    assertCurrency(entry.currency);
    assertAmount(entry.amountMinor, 'amountMinor');

    let inrEquivalentPaise: number;
    let fxRate: string | null = null;
    if (entry.currency === SETTLEMENT_CURRENCY) {
      if (
        entry.fxRate !== undefined &&
        parseFxRate(entry.fxRate) !== 10n ** BigInt(FX_RATE_SCALE)
      ) {
        throw new InvalidLedgerEntryError('INR entries cannot carry an FX rate other than 1');
      }
      if (
        entry.inrEquivalentPaise !== undefined &&
        entry.inrEquivalentPaise !== entry.amountMinor
      ) {
        throw new InvalidLedgerEntryError(
          'For INR entries inrEquivalentPaise must equal amountMinor',
        );
      }
      inrEquivalentPaise = entry.amountMinor;
    } else {
      if (entry.fxRate === undefined) {
        throw new InvalidLedgerEntryError(`${entry.currency} entries need an FX rate`);
      }
      fxRate = formatFxRate(parseFxRate(entry.fxRate));
      inrEquivalentPaise =
        entry.inrEquivalentPaise ?? convertMinor(entry.amountMinor, entry.currency, fxRate);
      assertAmount(inrEquivalentPaise, 'inrEquivalentPaise');
    }

    const providerRef = entry.providerRef?.trim() || null;
    if (providerRef && providerRef.length > 255) {
      throw new InvalidLedgerEntryError('providerRef is too long');
    }
    if (entry.provider && !['RAZORPAY', 'RAZORPAYX', 'INTERNAL'].includes(entry.provider)) {
      throw new InvalidLedgerEntryError('Unknown provider');
    }

    return {
      type: entry.type,
      direction: expected,
      projectId: entry.projectId ?? null,
      userId: entry.userId ?? null,
      amountMinor: entry.amountMinor,
      currency: entry.currency,
      inrEquivalentPaise,
      fxRate,
      provider: entry.provider ?? null,
      providerRef,
      actorId: entry.actor?.id ?? null,
      actorRole: entry.actor?.role ?? null,
      memo: cleanMemo(entry.memo),
    };
  }
}

function assertAmount(value: number, field: string): void {
  try {
    assertMinor(value);
  } catch {
    throw new InvalidLedgerEntryError(`${field} must be a non-negative integer in minor units`);
  }
  if (value <= 0) throw new InvalidLedgerEntryError(`${field} must be greater than zero`);
  if (value > MAX_LEDGER_AMOUNT_MINOR) {
    throw new InvalidLedgerEntryError(`${field} exceeds the per-entry limit`);
  }
}

/** Scaled BigInt (×10^8) back to an exact decimal string for the Decimal(18,8) column. */
function formatFxRate(scaled: bigint): string {
  const digits = scaled.toString().padStart(FX_RATE_SCALE + 1, '0');
  return `${digits.slice(0, -FX_RATE_SCALE)}.${digits.slice(-FX_RATE_SCALE)}`;
}

function cleanMemo(memo: string | null | undefined): string | null {
  if (typeof memo !== 'string') return null;
  const trimmed = memo.trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_MEMO_LENGTH) {
    throw new InvalidLedgerEntryError(`Memo must be at most ${MAX_MEMO_LENGTH} characters`);
  }
  return trimmed;
}

export function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}
