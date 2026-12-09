import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PaymentOrder, ProjectStatus } from '@prisma/client';
import { randomUUID } from 'crypto';
import { CurrencyCode } from '../../../common/money/currencies';
import { PrismaService } from '../../../database/prisma/prisma.service';
import { computeCreditsApplication } from '../credits/credits.calculator';
import { CreditsService } from '../credits/credits.service';
import { GatewayError, PAYMENT_GATEWAY, PaymentGateway } from '../gateway/razorpay.types';
import { BusinessConfigService } from '../ledger/business-config.service';
import { MoneyAuditService } from '../ledger/money-audit.service';
import { Actor, Tx } from '../ledger/tx';
import {
  OrderForClient,
  toClientOrderResponse,
  toClientPaymentSummary,
} from '../serializers/client-payment.mapper';
import { CreatePaymentIntentDto } from './dto/create-payment-intent.dto';
import { PaymentIntentResponseDto } from './dto/payment-intent-response.dto';
import { PaymentSummaryDto } from './dto/payment-summary.dto';
import { normaliseAndValidateGstin } from './gstin';

/** Project statuses that mean the project has already been paid for (AC-10). */
const PAID_STATES: ReadonlySet<ProjectStatus> = new Set([
  'IN_PROGRESS',
  'IN_REVIEW',
  'DELIVERED',
  'REVISION_REQUESTED',
  'COMPLETED',
]);

const LIVE_ORDER_STATUSES = ['CREATED', 'ATTEMPTED'] as const;

/**
 * Smallest amount we will send to Razorpay, per currency, in minor units (₹1 / 1.00).
 * ASSUMPTION: confirm the per-currency minimums against Razorpay's current docs (spec §15, PAY-07).
 */
export const MIN_ORDER_AMOUNT_MINOR: Record<CurrencyCode, number> = {
  INR: 100,
  USD: 100,
  GBP: 100,
  AUD: 100,
  EUR: 100,
  AED: 100,
  CAD: 100,
};

/**
 * A local order whose Razorpay id is still `pending_…` is either being created right now (the
 * request is between the DB write and the Razorpay call) or was abandoned by a crashed request.
 * Younger than this: tell the client to retry. Older: treat it as abandoned and replace it.
 */
export const PENDING_ORDER_GRACE_MS = 30_000;

export type SupersedeReason =
  'NEW_ORDER' | 'GATEWAY_ERROR' | 'QUOTE_UPDATED' | 'PROJECT_CANCELLED' | 'ABANDONED';

type Authed = { sub: string; role: string };
type Reused = { reuse: PaymentOrder };
type Created = { created: PaymentOrder; projectCode: string };

const isPending = (o: Pick<PaymentOrder, 'razorpayOrderId'>) =>
  o.razorpayOrderId.startsWith('pending_');

/**
 * Client checkout: the payment summary and the payment intent (spec §10.2).
 *
 * The amount, currency and credits are always computed here from our own database. The client
 * only says "use my credits: yes/no", so the price cannot be tampered with (T-SEC-01).
 */
@Injectable()
export class CheckoutService {
  private readonly logger = new Logger(CheckoutService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly businessConfig: BusinessConfigService,
    private readonly credits: CreditsService,
    private readonly audit: MoneyAuditService,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway,
  ) {}

  async getSummary(user: Authed, projectId: string): Promise<PaymentSummaryDto> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, clientId: user.sub },
      select: {
        id: true,
        status: true,
        quoteAmountMinor: true,
        quoteCurrency: true,
        quoteAmountInrPaise: true,
        quoteExpiresAt: true,
        quoteNote: true,
      },
    });
    if (!project) throw new NotFoundException('Project not found');

    const [profile, capBps] = await Promise.all([
      this.prisma.clientProfile.findUnique({
        where: { userId: user.sub },
        select: { creditBalanceInr: true },
      }),
      this.businessConfig.get('credits.capBps'),
    ]);
    return toClientPaymentSummary(project, profile?.creditBalanceInr ?? 0, capBps);
  }

  async createPaymentIntent(
    user: Authed,
    projectId: string,
    dto: CreatePaymentIntentDto,
    idempotencyKey: string,
    ip: string | null = null,
  ): Promise<PaymentIntentResponseDto> {
    const actor: Actor = { id: user.sub, role: user.role };
    const businessGstin = normaliseAndValidateGstin(dto.businessGstin);

    // 1. Same request again (double click, retry after a timeout) -> same answer.
    const prior = await this.prisma.paymentOrder.findUnique({
      where: { clientId_idempotencyKey: { clientId: user.sub, idempotencyKey } },
    });
    if (prior) return this.replay(prior, projectId);

    // Not the owner? 404 before we take any lock on someone else's project.
    const owned = await this.prisma.project.findFirst({
      where: { id: projectId, clientId: user.sub },
      select: { id: true },
    });
    if (!owned) throw new NotFoundException('Project not found');

    // 2. Phase A (one DB transaction): validate, reuse or supersede, reserve credits, save order.
    const local = await this.prisma.$transaction((tx) =>
      this.phaseA(tx as Tx, actor, projectId, dto, idempotencyKey, businessGstin, ip),
    );
    if ('reuse' in local) {
      return this.respond(local.reuse, await this.projectCode(projectId));
    }

    // 3. Phase B (no transaction): ask Razorpay. Amount and currency come ONLY from our DB row.
    const order = local.created;
    try {
      const rzp = await this.gateway.createOrder({
        amountMinor: order.payableMinor,
        currency: order.currency,
        receipt: order.id,
        notes: { paymentOrderId: order.id }, // ids only, no personal data
      });
      if (rzp.amount !== order.payableMinor || rzp.currency !== order.currency) {
        throw new Error('Razorpay order does not match the amount we asked for');
      }
      const saved = await this.prisma.paymentOrder.update({
        where: { id: order.id },
        data: { razorpayOrderId: rzp.id },
      });
      return this.respond(saved, local.projectCode);
    } catch (err) {
      // Razorpay failed (or answered with something wrong): free the credits and the "live order"
      // slot so the client can retry with a NEW Idempotency-Key.
      this.logger.error(
        `Razorpay order creation failed for payment order ${order.id}: ` +
          (err instanceof GatewayError ? err.code : (err as Error).message),
      );
      await this.prisma.$transaction((tx) =>
        this.supersedeOrder(tx as Tx, order, 'GATEWAY_ERROR', actor, ip),
      );
      throw new ServiceUnavailableException('Payment provider unavailable, please retry');
    }
  }

  /**
   * Cancels one live order: marks it SUPERSEDED, gives back its credits and audits it. Does
   * nothing (returns false) if the order is no longer live, e.g. it was paid in the meantime.
   * Must run inside the caller's transaction.
   */
  async supersedeOrder(
    tx: Tx,
    order: Pick<PaymentOrder, 'id'>,
    reason: SupersedeReason,
    actor: Actor | null = null,
    ip: string | null = null,
  ): Promise<boolean> {
    const res = await tx.paymentOrder.updateMany({
      where: { id: order.id, status: { in: [...LIVE_ORDER_STATUSES] } },
      data: { status: 'SUPERSEDED', supersededAt: new Date() },
    });
    if (res.count === 0) return false;

    const released = await this.credits.release(tx, order.id);
    await this.audit.record(tx, {
      actor,
      action: 'payment_order.supersede',
      targetType: 'payment_order',
      targetId: order.id,
      after: { reason, creditsReleasedPaise: released.amountPaise },
      ip,
    });
    return true;
  }

  /**
   * Supersedes every live order of a project. This is the hook for `project.quote_updated` and
   * `project.cancelled` (spec §5.3): the Projects module calls it inside the transaction that
   * changes the quote or cancels the project, so a stale order can never be paid afterwards.
   */
  async supersedeLiveOrdersForProject(
    tx: Tx,
    projectId: string,
    reason: Extract<SupersedeReason, 'QUOTE_UPDATED' | 'PROJECT_CANCELLED'>,
    actor: Actor | null = null,
  ): Promise<number> {
    const live = await tx.paymentOrder.findMany({
      where: { projectId, status: { in: [...LIVE_ORDER_STATUSES] } },
      select: { id: true },
    });
    let count = 0;
    for (const order of live) {
      if (await this.supersedeOrder(tx, order, reason, actor)) count++;
    }
    return count;
  }

  private async phaseA(
    tx: Tx,
    actor: Actor,
    projectId: string,
    dto: CreatePaymentIntentDto,
    idempotencyKey: string,
    businessGstin: string | null,
    ip: string | null,
  ): Promise<Reused | Created> {
    // One intent per project at a time: concurrent requests queue here.
    await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId}::uuid FOR UPDATE`;
    const project = await tx.project.findUnique({ where: { id: projectId } });
    if (!project || project.clientId !== actor.id) throw new NotFoundException('Project not found');

    if (project.paidAt || PAID_STATES.has(project.status)) {
      throw new ConflictException('Project already paid');
    }
    if (project.status !== 'AWAITING_PAYMENT') {
      throw new UnprocessableEntityException('Project is not awaiting payment');
    }
    const quote = project.quoteAmountMinor;
    const quoteInr = project.quoteAmountInrPaise;
    const currency = project.quoteCurrency;
    if (!quote || !quoteInr || !currency) throw new UnprocessableEntityException('No quote');
    if (project.quoteExpiresAt && project.quoteExpiresAt.getTime() <= Date.now()) {
      throw new UnprocessableEntityException('Quote expired');
    }

    // Reuse the live order if nothing changed (stops order spam); otherwise replace it.
    const live = await tx.paymentOrder.findFirst({
      where: { projectId, status: { in: [...LIVE_ORDER_STATUSES] } },
    });
    if (live) {
      if (isPending(live)) {
        if (Date.now() - live.createdAt.getTime() < PENDING_ORDER_GRACE_MS) {
          throw new ConflictException(
            'A payment is already being prepared, retry in a few seconds',
          );
        }
        await this.supersedeOrder(tx, live, 'ABANDONED', actor, ip);
      } else if (
        live.quoteVersion === project.quoteVersion &&
        live.creditsAppliedPaise > 0 === dto.applyCredits
      ) {
        return { reuse: live };
      } else {
        await this.supersedeOrder(tx, live, 'NEW_ORDER', actor, ip);
      }
    }

    let creditsMinor = 0;
    let creditsPaise = 0;
    let payableMinor = quote;
    if (dto.applyCredits) {
      const balance = await this.lockBalance(tx, actor.id);
      const capBps = await this.businessConfig.get('credits.capBps', tx);
      ({ creditsMinor, creditsPaise, payableMinor } = computeCreditsApplication({
        quoteMinor: quote,
        quoteInrPaise: quoteInr,
        balancePaise: balance,
        capBps,
      }));
    }
    if (payableMinor < MIN_ORDER_AMOUNT_MINOR[currency]) {
      throw new UnprocessableEntityException('Amount below minimum');
    }

    const id = randomUUID();
    const order = await tx.paymentOrder.create({
      data: {
        id,
        projectId,
        clientId: actor.id,
        quoteVersion: project.quoteVersion,
        currency,
        quoteAmountMinor: quote,
        quoteAmountInrPaise: quoteInr,
        creditsAppliedMinor: creditsMinor,
        creditsAppliedPaise: creditsPaise,
        payableMinor,
        razorpayOrderId: `pending_${randomUUID()}`,
        receipt: id,
        idempotencyKey,
        businessGstin,
      },
    });
    if (creditsPaise > 0) await this.credits.hold(tx, actor.id, creditsPaise, order.id, projectId);

    await this.audit.record(tx, {
      actor,
      action: 'payment_order.create',
      targetType: 'payment_order',
      targetId: order.id,
      after: { payableMinor, currency, creditsAppliedMinor: creditsMinor },
      ip,
    });
    return { created: order, projectCode: project.projectCode };
  }

  /** Reads the client's balance and locks the row until the transaction ends. */
  private async lockBalance(tx: Tx, clientId: string): Promise<number> {
    const rows = await tx.$queryRaw<{ credit_balance_inr: number }[]>`
      SELECT credit_balance_inr FROM client_profiles WHERE user_id = ${clientId}::uuid FOR UPDATE`;
    return rows[0]?.credit_balance_inr ?? 0;
  }

  private async replay(prior: PaymentOrder, projectId: string): Promise<PaymentIntentResponseDto> {
    if (prior.projectId !== projectId) {
      throw new UnprocessableEntityException('This Idempotency-Key was used for another project');
    }
    if (!['CREATED', 'ATTEMPTED'].includes(prior.status) || isPending(prior)) {
      throw new ConflictException(
        'This payment attempt is no longer valid, retry with a new Idempotency-Key',
      );
    }
    return this.respond(prior, await this.projectCode(projectId));
  }

  private respond(order: OrderForClient, projectCode: string): PaymentIntentResponseDto {
    return toClientOrderResponse(
      order,
      projectCode,
      this.config.getOrThrow<string>('razorpay.keyId'),
    );
  }

  private async projectCode(projectId: string): Promise<string> {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { projectCode: true },
    });
    if (!project) throw new NotFoundException('Project not found');
    return project.projectCode;
  }
}
