/**
 * PAY-07 integration test against a REAL Postgres: payment intent with credits, idempotent
 * replay, one live order per project under concurrency, Razorpay failure rollback and
 * supersede-on-quote-change. Razorpay itself is the in-memory fake.
 *
 * Runs only when TEST_DATABASE_URL points at a disposable database with `prisma migrate deploy`
 * applied (credit and audit rows are append-only and can never be cleaned up). Skipped otherwise.
 */
import { ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../src/database/prisma/prisma.service';
import { CheckoutService } from '../src/modules/payments/checkout/checkout.service';
import { PaymentIntentResponseDto } from '../src/modules/payments/checkout/dto/payment-intent-response.dto';
import { CreditsService } from '../src/modules/payments/credits/credits.service';
import { GatewayError } from '../src/modules/payments/gateway/razorpay.types';
import { FakeRazorpayClient } from '../src/modules/payments/gateway/testing/fake-razorpay.client';
import { BusinessConfigService } from '../src/modules/payments/ledger/business-config.service';
import { MoneyAuditService } from '../src/modules/payments/ledger/money-audit.service';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

d('client checkout: payment summary and payment intent (PAY-07)', () => {
  let db: PrismaClient;
  let gateway: FakeRazorpayClient;
  let checkout: CheckoutService;
  const u = () => `t${Date.now()}${Math.floor(Math.random() * 1e6)}`;

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
  });
  afterAll(async () => db.$disconnect());

  beforeEach(() => {
    gateway = new FakeRazorpayClient();
    // The fake numbers its orders from 1 in every test, but this database keeps earlier runs' rows
    // (razorpay_order_id is unique), so give each fake order a unique id.
    const fakeCreateOrder = gateway.createOrder.bind(gateway);
    gateway.createOrder = async (input) => {
      const original = await fakeCreateOrder(input);
      gateway.orders.delete(original.id);
      const order = { ...original, id: `order_${randomUUID().slice(0, 18)}` };
      gateway.orders.set(order.id, order);
      return order;
    };
    const prisma = db as unknown as PrismaService;
    const config = new ConfigService({ razorpay: { keyId: 'rzp_test_e2e' } });
    const audit = new MoneyAuditService();
    checkout = new CheckoutService(
      prisma,
      config,
      new BusinessConfigService(prisma, audit),
      new CreditsService(prisma, config),
      audit,
      gateway,
    );
  });

  /** A client with `balance` paise of credits and a project awaiting payment for ₹12 500. */
  async function newScenario(balance = 50_000, projectOver: Record<string, unknown> = {}) {
    const user = await db.user.create({ data: { email: `${u()}@test.dev` } });
    await db.clientProfile.create({
      data: { userId: user.id, referralCode: `AX-${u()}`, creditBalanceInr: balance },
    });
    if (balance > 0) {
      await db.creditLedgerEntry.create({
        data: {
          clientId: user.id,
          type: 'REFERRAL_EARNED',
          amountPaise: balance,
          balanceAfterPaise: balance,
          reason: 'seed',
        },
      });
    }
    const project = await db.project.create({
      data: {
        projectCode: u(),
        clientId: user.id,
        category: 'OTHER',
        title: 't',
        outcomeDescription: 't',
        status: 'AWAITING_PAYMENT',
        quoteAmountMinor: 1_250_000,
        quoteCurrency: 'INR',
        quoteAmountInrPaise: 1_250_000,
        quoteVersion: 1,
        quoteExpiresAt: new Date(Date.now() + 3_600_000),
        ...projectOver,
      },
    });
    return {
      user: { sub: user.id, role: 'CLIENT' },
      clientId: user.id,
      projectId: project.id,
      code: project.projectCode,
    };
  }

  const balanceOf = async (clientId: string) =>
    (await db.clientProfile.findUniqueOrThrow({ where: { userId: clientId } })).creditBalanceInr;
  const ledgerSum = async (clientId: string) =>
    (await db.creditLedgerEntry.aggregate({ where: { clientId }, _sum: { amountPaise: true } }))
      ._sum.amountPaise ?? 0;
  const liveOrders = (projectId: string) =>
    db.paymentOrder.findMany({ where: { projectId, status: { in: ['CREATED', 'ATTEMPTED'] } } });

  it('summary matches the spec example and exposes nothing internal', async () => {
    const s = await newScenario(50_000, { expectedDoerCostInr: 900_000, marginInr: 350_000 });
    const out = await checkout.getSummary(s.user, s.projectId);
    expect(out).toMatchObject({
      projectId: s.projectId,
      status: 'AWAITING_PAYMENT',
      credits: { balancePaise: 50_000, maxApplicableMinor: 375_000, applicableMinor: 50_000 },
      payableMinor: { withCredits: 1_200_000, withoutCredits: 1_250_000 },
    });
    expect(JSON.stringify(out)).not.toMatch(
      /expectedDoerCost|marginInr|quoteAmountInr|900000|350000/,
    );
  });

  it("summary of someone else's project is a 404", async () => {
    const a = await newScenario();
    const b = await newScenario();
    await expect(checkout.getSummary(b.user, a.projectId)).rejects.toThrow('Project not found');
  });

  it('intent with credits: order saved, credits held, Razorpay called with our amount', async () => {
    const s = await newScenario(50_000);
    const out = await checkout.createPaymentIntent(
      s.user,
      s.projectId,
      { applyCredits: true },
      randomUUID(),
    );

    expect(out).toMatchObject({
      keyId: 'rzp_test_e2e',
      amountMinor: 1_200_000,
      currency: 'INR',
      creditsAppliedMinor: 50_000,
      projectCode: s.code,
    });
    const [order] = await liveOrders(s.projectId);
    expect(order).toMatchObject({
      razorpayOrderId: out.razorpayOrderId,
      payableMinor: 1_200_000,
      creditsAppliedPaise: 50_000,
      receipt: order.id,
    });
    expect(gateway.orders.get(out.razorpayOrderId)).toMatchObject({
      amount: 1_200_000,
      currency: 'INR',
    });
    expect(await balanceOf(s.clientId)).toBe(0);
    expect(await ledgerSum(s.clientId)).toBe(0);
    expect(
      await db.auditLog.count({ where: { action: 'payment_order.create', targetId: order.id } }),
    ).toBe(1);
  });

  it('same Idempotency-Key returns the same order and creates nothing new', async () => {
    const s = await newScenario(50_000);
    const key = randomUUID();
    const first = await checkout.createPaymentIntent(
      s.user,
      s.projectId,
      { applyCredits: true },
      key,
    );
    const second = await checkout.createPaymentIntent(
      s.user,
      s.projectId,
      { applyCredits: true },
      key,
    );
    expect(second).toEqual(first);
    expect(gateway.orders.size).toBe(1);
    expect(await db.paymentOrder.count({ where: { projectId: s.projectId } })).toBe(1);
    expect(await balanceOf(s.clientId)).toBe(0); // held once, not twice
  });

  it('a new key with the same choices reuses the live order', async () => {
    const s = await newScenario(0);
    const a = await checkout.createPaymentIntent(
      s.user,
      s.projectId,
      { applyCredits: false },
      randomUUID(),
    );
    const b = await checkout.createPaymentIntent(
      s.user,
      s.projectId,
      { applyCredits: false },
      randomUUID(),
    );
    expect(b.razorpayOrderId).toBe(a.razorpayOrderId);
    expect(gateway.orders.size).toBe(1);
  });

  it('flipping the credits choice replaces the order and gives the credits back', async () => {
    const s = await newScenario(50_000);
    await checkout.createPaymentIntent(s.user, s.projectId, { applyCredits: true }, randomUUID());
    expect(await balanceOf(s.clientId)).toBe(0);

    const second = await checkout.createPaymentIntent(
      s.user,
      s.projectId,
      { applyCredits: false },
      randomUUID(),
    );
    expect(second.amountMinor).toBe(1_250_000);
    expect(await balanceOf(s.clientId)).toBe(50_000);
    expect(await ledgerSum(s.clientId)).toBe(50_000);
    const orders = await db.paymentOrder.findMany({ where: { projectId: s.projectId } });
    expect(orders.map((o) => o.status).sort()).toEqual(['CREATED', 'SUPERSEDED']);
  });

  it('parallel intents (different keys) leave exactly one live order and one credit hold', async () => {
    const s = await newScenario(50_000);
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () =>
        checkout.createPaymentIntent(s.user, s.projectId, { applyCredits: true }, randomUUID()),
      ),
    );

    const ok = results.filter(
      (r): r is PromiseFulfilledResult<PaymentIntentResponseDto> => r.status === 'fulfilled',
    );
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok.length).toBeGreaterThanOrEqual(1);
    for (const f of failed) expect(f.reason).toBeInstanceOf(ConflictException);
    expect(new Set(ok.map((r) => r.value.razorpayOrderId)).size).toBe(1);

    expect(await liveOrders(s.projectId)).toHaveLength(1);
    expect(
      await db.creditLedgerEntry.count({ where: { clientId: s.clientId, type: 'HOLD' } }),
    ).toBe(1);
    expect(await balanceOf(s.clientId)).toBe(0);
    expect(await ledgerSum(s.clientId)).toBe(0);
  });

  it('Razorpay failure: 503, credits released, no live order, a new key works', async () => {
    const s = await newScenario(50_000);
    gateway.failNext = new GatewayError('down', false, 'GATEWAY_TIMEOUT');
    await expect(
      checkout.createPaymentIntent(s.user, s.projectId, { applyCredits: true }, randomUUID()),
    ).rejects.toThrow('Payment provider unavailable');

    expect(await balanceOf(s.clientId)).toBe(50_000);
    expect(await ledgerSum(s.clientId)).toBe(50_000);
    expect(await liveOrders(s.projectId)).toHaveLength(0);

    const retry = await checkout.createPaymentIntent(
      s.user,
      s.projectId,
      { applyCredits: true },
      randomUUID(),
    );
    expect(retry.amountMinor).toBe(1_200_000);
  });

  it('replaying the key of a failed attempt is a 409 (use a new key)', async () => {
    const s = await newScenario(0);
    const key = randomUUID();
    gateway.failNext = new GatewayError('down', false, 'GATEWAY_TIMEOUT');
    await expect(
      checkout.createPaymentIntent(s.user, s.projectId, { applyCredits: false }, key),
    ).rejects.toThrow();
    await expect(
      checkout.createPaymentIntent(s.user, s.projectId, { applyCredits: false }, key),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('project.quote_updated / cancelled: live orders are superseded and credits returned', async () => {
    const s = await newScenario(50_000);
    await checkout.createPaymentIntent(s.user, s.projectId, { applyCredits: true }, randomUUID());

    const n = await db.$transaction((tx) =>
      checkout.supersedeLiveOrdersForProject(tx, s.projectId, 'QUOTE_UPDATED'),
    );
    expect(n).toBe(1);
    expect(await liveOrders(s.projectId)).toHaveLength(0);
    expect(await balanceOf(s.clientId)).toBe(50_000);
    expect(await ledgerSum(s.clientId)).toBe(50_000);
    const order = await db.paymentOrder.findFirstOrThrow({ where: { projectId: s.projectId } });
    expect(order.supersededAt).not.toBeNull();

    // A second call is a harmless no-op.
    expect(
      await db.$transaction((tx) =>
        checkout.supersedeLiveOrdersForProject(tx, s.projectId, 'PROJECT_CANCELLED'),
      ),
    ).toBe(0);
    expect(await balanceOf(s.clientId)).toBe(50_000);
  });

  it('AC-10: a paid project answers 409 and creates nothing', async () => {
    const s = await newScenario(50_000, { status: 'IN_PROGRESS', paidAt: new Date() });
    await expect(
      checkout.createPaymentIntent(s.user, s.projectId, { applyCredits: true }, randomUUID()),
    ).rejects.toThrow('Project already paid');
    expect(await db.paymentOrder.count({ where: { projectId: s.projectId } })).toBe(0);
    expect(await balanceOf(s.clientId)).toBe(50_000);
  });

  it('422s: expired quote, no quote, not awaiting payment', async () => {
    const expired = await newScenario(0, { quoteExpiresAt: new Date(Date.now() - 1_000) });
    await expect(
      checkout.createPaymentIntent(
        expired.user,
        expired.projectId,
        { applyCredits: false },
        randomUUID(),
      ),
    ).rejects.toThrow('Quote expired');

    const noQuote = await newScenario(0, {
      quoteAmountMinor: null,
      quoteCurrency: null,
      quoteAmountInrPaise: null,
    });
    await expect(
      checkout.createPaymentIntent(
        noQuote.user,
        noQuote.projectId,
        { applyCredits: false },
        randomUUID(),
      ),
    ).rejects.toThrow('No quote');

    const cancelled = await newScenario(0, { status: 'CANCELLED' });
    await expect(
      checkout.createPaymentIntent(
        cancelled.user,
        cancelled.projectId,
        { applyCredits: false },
        randomUUID(),
      ),
    ).rejects.toThrow('not awaiting payment');
  });

  it("someone else's project is a 404 and no order is created", async () => {
    const owner = await newScenario(0);
    const stranger = await newScenario(0);
    await expect(
      checkout.createPaymentIntent(
        stranger.user,
        owner.projectId,
        { applyCredits: false },
        randomUUID(),
      ),
    ).rejects.toThrow('Project not found');
    expect(await db.paymentOrder.count({ where: { projectId: owner.projectId } })).toBe(0);
  });

  it('stores a normalised GSTIN on the order', async () => {
    const s = await newScenario(0);
    await checkout.createPaymentIntent(
      s.user,
      s.projectId,
      { applyCredits: false, businessGstin: ' 29aagcb7383j1z4 ' },
      randomUUID(),
    );
    const [order] = await liveOrders(s.projectId);
    expect(order.businessGstin).toBe('29AAGCB7383J1Z4');
  });
});
