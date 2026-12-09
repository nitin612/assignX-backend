import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CreditEntryType, CreditLedgerEntry } from '@prisma/client';
import { fromMinor } from '../../../common/money/money';
import { PrismaService } from '../../../database/prisma/prisma.service';
import { assertInTransaction, Tx } from '../ledger/tx';
import { CreditLedgerItemKind, CreditsOverviewDto } from './dto/credits-overview.dto';

export class InsufficientCreditsError extends ConflictException {
  constructor(
    readonly requestedPaise: number,
    readonly availablePaise: number,
  ) {
    super('Not enough credits available');
    this.name = 'InsufficientCreditsError';
  }
}

/** A HOLD already exists for this order (`(type, payment_order_id)` is unique). */
export class CreditHoldAlreadyExistsError extends ConflictException {
  constructor(readonly orderId: string) {
    super(`Credits are already held for payment order ${orderId}`);
    this.name = 'CreditHoldAlreadyExistsError';
  }
}

/** The order was paid, so its credits are spent and can no longer be released. */
export class CreditsAlreadyConsumedError extends ConflictException {
  constructor(readonly orderId: string) {
    super(`Payment order ${orderId} is paid; its credits cannot be released`);
    this.name = 'CreditsAlreadyConsumedError';
  }
}

export interface CreditHoldResult {
  ledgerEntryId: string;
  amountPaise: number;
  balanceAfterPaise: number;
}

export interface CreditReleaseResult {
  /** false = nothing happened: the order never held credits, or they were already released. */
  released: boolean;
  amountPaise: number;
  balanceAfterPaise: number | null;
}

/** What the client sees for each ledger row. Internal reasons and ids are never exposed. */
const KIND_BY_TYPE: Record<CreditEntryType, CreditLedgerItemKind> = {
  REFERRAL_EARNED: 'EARNED',
  HOLD: 'REDEEMED',
  HOLD_RELEASE: 'RETURNED',
  REFUND_RETURN: 'RETURNED',
  ADJUSTMENT: 'ADJUSTMENT',
};

const DESCRIPTION_BY_TYPE: Record<CreditEntryType, string> = {
  REFERRAL_EARNED: 'Referral reward',
  HOLD: 'Used on a project payment',
  HOLD_RELEASE: 'Returned: payment was not completed',
  REFUND_RETURN: 'Returned: project refunded',
  ADJUSTMENT: 'Adjustment by AssignExperts',
};

export const CREDITS_DEFAULT_PAGE_SIZE = 20;
export const CREDITS_MAX_PAGE_SIZE = 100;
const DEFAULT_WEB_URL = 'http://localhost:3000';

/**
 * Client credits: the read model for `GET /credits` and the hold / release primitives used by
 * checkout (PAY-07), the capture handler (PAY-09) and refunds (PAY-15).
 *
 * `client_profiles.credit_balance_inr` is a cached sum of `credits_ledger`. Every balance change
 * is ONE guarded UPDATE plus ONE ledger row, in the caller's transaction, so
 * `balance == sum(ledger)` always holds. 1 credit = ₹1 = 100 paise (rule M2).
 */
@Injectable()
export class CreditsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async getOverview(clientId: string, page: number, limit: number): Promise<CreditsOverviewDto> {
    const profile = await this.prisma.clientProfile.findUnique({
      where: { userId: clientId },
      select: { creditBalanceInr: true, referralCode: true },
    });
    if (!profile) throw new NotFoundException('Client profile not found');

    const [total, rows] = await Promise.all([
      this.prisma.creditLedgerEntry.count({ where: { clientId } }),
      this.prisma.creditLedgerEntry.findMany({
        where: { clientId },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return {
      balancePaise: profile.creditBalanceInr,
      balanceInr: fromMinor(profile.creditBalanceInr, 'INR'),
      referral: {
        code: profile.referralCode,
        link: this.referralLink(profile.referralCode),
      },
      ledger: {
        items: rows.map(toLedgerItem),
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }

  /**
   * Reserves `paise` of the client's credits for a payment order. Call it inside the same
   * transaction that creates the order.
   *
   * The balance is reduced by a single guarded statement (`… WHERE credit_balance_inr >= paise`),
   * so two orders racing for the same credits can never overdraw: the loser gets
   * `InsufficientCreditsError` (spec E9) and should recompute with the fresh balance.
   */
  async hold(
    tx: Tx,
    clientId: string,
    paise: number,
    orderId: string,
    projectId: string | null = null,
  ): Promise<CreditHoldResult> {
    assertInTransaction(tx);
    assertPositivePaise(paise);

    const existing = await tx.creditLedgerEntry.findUnique({
      where: { type_paymentOrderId: { type: 'HOLD', paymentOrderId: orderId } },
      select: { id: true },
    });
    if (existing) throw new CreditHoldAlreadyExistsError(orderId);

    const updated = await tx.$queryRaw<{ credit_balance_inr: number }[]>`
      UPDATE client_profiles
         SET credit_balance_inr = credit_balance_inr - ${paise}, updated_at = now()
       WHERE user_id = ${clientId}::uuid AND credit_balance_inr >= ${paise}
   RETURNING credit_balance_inr`;
    if (updated.length === 0) {
      const profile = await tx.clientProfile.findUnique({
        where: { userId: clientId },
        select: { creditBalanceInr: true },
      });
      if (!profile) throw new NotFoundException('Client profile not found');
      throw new InsufficientCreditsError(paise, profile.creditBalanceInr);
    }
    const balanceAfterPaise = updated[0].credit_balance_inr;

    const entry = await tx.creditLedgerEntry.create({
      data: {
        clientId,
        type: 'HOLD',
        amountPaise: -paise,
        balanceAfterPaise,
        projectId,
        paymentOrderId: orderId,
        reason: `Credits reserved for payment order ${orderId}`,
      },
    });
    return { ledgerEntryId: entry.id, amountPaise: paise, balanceAfterPaise };
  }

  /**
   * Gives back the credits held for an order that will not be paid (superseded, cancelled,
   * unapplied). Safe to call twice, or for an order that never held credits: both are no-ops.
   * Refuses once the order is PAID, because then the credits have been spent.
   */
  async release(tx: Tx, orderId: string): Promise<CreditReleaseResult> {
    assertInTransaction(tx);

    const hold = await tx.creditLedgerEntry.findUnique({
      where: { type_paymentOrderId: { type: 'HOLD', paymentOrderId: orderId } },
    });
    if (!hold) return { released: false, amountPaise: 0, balanceAfterPaise: null };

    // Lock the client's balance row first: two concurrent releases of the same order queue up
    // here, so the second one sees the first one's HOLD_RELEASE and does nothing.
    await tx.$queryRaw`SELECT 1 FROM client_profiles WHERE user_id = ${hold.clientId}::uuid FOR UPDATE`;

    const already = await tx.creditLedgerEntry.findUnique({
      where: { type_paymentOrderId: { type: 'HOLD_RELEASE', paymentOrderId: orderId } },
      select: { balanceAfterPaise: true },
    });
    if (already) return { released: false, amountPaise: 0, balanceAfterPaise: null };

    const order = await tx.paymentOrder.findUnique({
      where: { id: orderId },
      select: { status: true },
    });
    if (order?.status === 'PAID') throw new CreditsAlreadyConsumedError(orderId);

    const paise = -hold.amountPaise;
    const updated = await tx.$queryRaw<{ credit_balance_inr: number }[]>`
      UPDATE client_profiles
         SET credit_balance_inr = credit_balance_inr + ${paise}, updated_at = now()
       WHERE user_id = ${hold.clientId}::uuid
   RETURNING credit_balance_inr`;
    if (updated.length === 0) throw new NotFoundException('Client profile not found');
    const balanceAfterPaise = updated[0].credit_balance_inr;

    await tx.creditLedgerEntry.create({
      data: {
        clientId: hold.clientId,
        type: 'HOLD_RELEASE',
        amountPaise: paise,
        balanceAfterPaise,
        projectId: hold.projectId,
        paymentOrderId: orderId,
        reason: `Credits released for payment order ${orderId}`,
      },
    });
    return { released: true, amountPaise: paise, balanceAfterPaise };
  }

  private referralLink(code: string): string {
    const base = (this.config.get<string>('web.baseUrl') ?? DEFAULT_WEB_URL).replace(/\/+$/, '');
    return `${base}/signup?ref=${encodeURIComponent(code)}`;
  }
}

function assertPositivePaise(paise: number): void {
  if (!Number.isSafeInteger(paise) || paise <= 0) {
    throw new RangeError('Credit amount must be a positive integer number of paise');
  }
}

function toLedgerItem(row: CreditLedgerEntry) {
  return {
    id: row.id,
    kind: KIND_BY_TYPE[row.type],
    description: DESCRIPTION_BY_TYPE[row.type],
    amountPaise: row.amountPaise,
    balanceAfterPaise: row.balanceAfterPaise,
    projectId: row.projectId,
    createdAt: row.createdAt.toISOString(),
  };
}
