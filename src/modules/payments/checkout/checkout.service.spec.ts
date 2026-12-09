import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../../database/prisma/prisma.service';
import { CreditsService } from '../credits/credits.service';
import { FakeRazorpayClient } from '../gateway/testing/fake-razorpay.client';
import { GatewayError } from '../gateway/razorpay.types';
import { BusinessConfigService } from '../ledger/business-config.service';
import { MoneyAuditService } from '../ledger/money-audit.service';
import { CheckoutService, PENDING_ORDER_GRACE_MS } from './checkout.service';

const USER = { sub: 'c1', role: 'CLIENT' };
const PROJECT_ID = '11111111-1111-4111-8111-111111111111';
const KEY = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

const baseProject = () => ({
  id: PROJECT_ID,
  clientId: 'c1',
  projectCode: 'AX-1',
  status: 'AWAITING_PAYMENT',
  paidAt: null,
  quoteAmountMinor: 1_250_000,
  quoteCurrency: 'INR',
  quoteAmountInrPaise: 1_250_000,
  quoteExpiresAt: new Date(Date.now() + 3_600_000),
  quoteVersion: 3,
});

const liveOrder = (over: Record<string, unknown> = {}) => ({
  id: 'o-live',
  projectId: PROJECT_ID,
  clientId: 'c1',
  status: 'CREATED',
  quoteVersion: 3,
  razorpayOrderId: 'order_live',
  creditsAppliedPaise: 0,
  creditsAppliedMinor: 0,
  payableMinor: 1_250_000,
  currency: 'INR',
  createdAt: new Date(Date.now() - 600_000),
  ...over,
});

function setup(
  opts: {
    project?: Record<string, unknown> | null;
    live?: unknown;
    prior?: unknown;
    balance?: number;
  } = {},
) {
  const project = opts.project === undefined ? baseProject() : opts.project;
  let lastCreated: Record<string, unknown> = {};
  const tx = {
    $queryRaw: jest
      .fn()
      .mockImplementation(async () => [{ credit_balance_inr: opts.balance ?? 50_000 }]),
    project: { findUnique: jest.fn().mockResolvedValue(project) },
    paymentOrder: {
      findFirst: jest.fn().mockResolvedValue(opts.live ?? null),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(async ({ data }) => {
        lastCreated = { ...data, status: 'CREATED', createdAt: new Date() };
        return lastCreated;
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const prisma = {
    $transaction: jest.fn(async (cb: (t: unknown) => unknown) => cb(tx)),
    paymentOrder: {
      findUnique: jest.fn().mockResolvedValue(opts.prior ?? null),
      update: jest.fn(async ({ data }) => ({ ...lastCreated, ...data })),
    },
    project: {
      findFirst: jest.fn().mockResolvedValue(project && { id: PROJECT_ID, ...(project as object) }),
      findUnique: jest.fn().mockResolvedValue({ projectCode: 'AX-1' }),
    },
    clientProfile: { findUnique: jest.fn().mockResolvedValue({ creditBalanceInr: 50_000 }) },
  };
  const businessConfig = { get: jest.fn().mockResolvedValue(3_000) };
  const credits = {
    hold: jest.fn().mockResolvedValue({}),
    release: jest
      .fn()
      .mockResolvedValue({ released: true, amountPaise: 0, balanceAfterPaise: null }),
  };
  const audit = { record: jest.fn().mockResolvedValue({}) };
  const gateway = new FakeRazorpayClient();
  const service = new CheckoutService(
    prisma as unknown as PrismaService,
    { getOrThrow: jest.fn().mockReturnValue('rzp_test_key') } as unknown as ConfigService,
    businessConfig as unknown as BusinessConfigService,
    credits as unknown as CreditsService,
    audit as unknown as MoneyAuditService,
    gateway,
  );
  return { service, tx, prisma, credits, audit, gateway, businessConfig };
}

const intent = (s: CheckoutService, applyCredits = false, extra: Record<string, unknown> = {}) =>
  s.createPaymentIntent(USER, PROJECT_ID, { applyCredits, ...extra }, KEY);

describe('CheckoutService.createPaymentIntent', () => {
  it('creates a local order, calls Razorpay with our amount and returns the allowlisted response', async () => {
    const t = setup();
    const out = await intent(t.service);

    const created = t.tx.paymentOrder.create.mock.calls[0][0].data;
    expect(created).toMatchObject({
      projectId: PROJECT_ID,
      clientId: 'c1',
      quoteVersion: 3,
      currency: 'INR',
      quoteAmountMinor: 1_250_000,
      creditsAppliedMinor: 0,
      payableMinor: 1_250_000,
      idempotencyKey: KEY,
      businessGstin: null,
    });
    expect(created.razorpayOrderId).toMatch(/^pending_/);
    expect(created.receipt).toBe(created.id);

    const [rzp] = [...t.gateway.orders.values()];
    expect(rzp).toMatchObject({ amount: 1_250_000, currency: 'INR', receipt: created.id });
    expect(rzp.notes).toEqual({ paymentOrderId: created.id });
    expect(t.credits.hold).not.toHaveBeenCalled();
    expect(out).toEqual({
      razorpayOrderId: rzp.id,
      keyId: 'rzp_test_key',
      amountMinor: 1_250_000,
      currency: 'INR',
      creditsAppliedMinor: 0,
      projectCode: 'AX-1',
    });
  });

  it('applies credits up to the admin-set cap and holds exactly that many paise', async () => {
    const t = setup({ balance: 9_000_000 });
    t.businessConfig.get.mockResolvedValue(2_000); // admin lowered the cap to 20%
    await intent(t.service, true);

    const created = t.tx.paymentOrder.create.mock.calls[0][0].data;
    expect(created).toMatchObject({
      creditsAppliedMinor: 250_000,
      creditsAppliedPaise: 250_000,
      payableMinor: 1_000_000,
    });
    expect(t.credits.hold).toHaveBeenCalledWith(t.tx, 'c1', 250_000, created.id, PROJECT_ID);
    expect(t.businessConfig.get).toHaveBeenCalledWith('credits.capBps', t.tx);
    expect([...t.gateway.orders.values()][0].amount).toBe(1_000_000);
  });

  it('does not touch credits when applyCredits is false, whatever the balance', async () => {
    const t = setup({ balance: 9_000_000 });
    await intent(t.service, false);
    expect(t.credits.hold).not.toHaveBeenCalled();
    expect(t.tx.paymentOrder.create.mock.calls[0][0].data.creditsAppliedPaise).toBe(0);
  });

  it('stores a normalised GSTIN and rejects an invalid one before touching the database', async () => {
    const t = setup();
    await intent(t.service, false, { businessGstin: ' 29aagcb7383j1z4 ' });
    expect(t.tx.paymentOrder.create.mock.calls[0][0].data.businessGstin).toBe('29AAGCB7383J1Z4');

    const t2 = setup();
    await expect(
      intent(t2.service, false, { businessGstin: '29AAGCB7383J1Z5' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(t2.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('writes an audit row for the new order in the same transaction', async () => {
    const t = setup();
    await intent(t.service);
    expect(t.audit.record).toHaveBeenCalledWith(
      t.tx,
      expect.objectContaining({ action: 'payment_order.create', targetType: 'payment_order' }),
    );
  });

  describe('replay (same Idempotency-Key)', () => {
    const prior = {
      ...liveOrder({ id: 'o-prior', razorpayOrderId: 'order_prior' }),
      idempotencyKey: KEY,
    };

    it('returns the first result without a transaction or a Razorpay call', async () => {
      const t = setup({ prior });
      const out = await intent(t.service);
      expect(out.razorpayOrderId).toBe('order_prior');
      expect(t.prisma.$transaction).not.toHaveBeenCalled();
      expect(t.gateway.orders.size).toBe(0);
    });

    it('422 when the key was used for another project', async () => {
      const t = setup({ prior: { ...prior, projectId: '22222222-2222-4222-8222-222222222222' } });
      await expect(intent(t.service)).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it.each([
      ['SUPERSEDED', 'order_prior'],
      ['PAID', 'order_prior'],
      ['CREATED', 'pending_abc'],
    ])('409 for a %s order with id %s', async (status, razorpayOrderId) => {
      const t = setup({ prior: { ...prior, status, razorpayOrderId } });
      await expect(intent(t.service)).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('validation (spec §8.1 errors)', () => {
    it("404 for someone else's or a missing project, before any lock", async () => {
      const t = setup({ project: null });
      await expect(intent(t.service)).rejects.toBeInstanceOf(NotFoundException);
      expect(t.prisma.$transaction).not.toHaveBeenCalled();
    });

    it('404 if the project turns out to belong to someone else inside the transaction', async () => {
      const t = setup({ project: { ...baseProject(), clientId: 'other' } });
      t.prisma.project.findFirst.mockResolvedValue({ id: PROJECT_ID });
      await expect(intent(t.service)).rejects.toBeInstanceOf(NotFoundException);
    });

    it.each(['IN_PROGRESS', 'IN_REVIEW', 'DELIVERED', 'REVISION_REQUESTED', 'COMPLETED'])(
      '409 AC-10: project already paid (%s)',
      async (status) => {
        const t = setup({ project: { ...baseProject(), status } });
        await expect(intent(t.service)).rejects.toThrow(/already paid/);
        expect(t.gateway.orders.size).toBe(0);
      },
    );

    it('409 when paidAt is set even if the status looks open', async () => {
      const t = setup({ project: { ...baseProject(), paidAt: new Date() } });
      await expect(intent(t.service)).rejects.toBeInstanceOf(ConflictException);
    });

    it.each(['DRAFT', 'AWAITING_QUOTE', 'CANCELLED'])(
      '422 when the project is %s',
      async (status) => {
        const t = setup({ project: { ...baseProject(), status } });
        await expect(intent(t.service)).rejects.toThrow(/not awaiting payment/);
      },
    );

    it('422 when there is no quote', async () => {
      const t = setup({ project: { ...baseProject(), quoteAmountMinor: null } });
      await expect(intent(t.service)).rejects.toThrow('No quote');
    });

    it('422 when the quote has expired', async () => {
      const t = setup({ project: { ...baseProject(), quoteExpiresAt: new Date(Date.now() - 1) } });
      await expect(intent(t.service)).rejects.toThrow('Quote expired');
      expect(t.gateway.orders.size).toBe(0);
    });

    it('422 when the amount is below the minimum', async () => {
      const t = setup({
        project: { ...baseProject(), quoteAmountMinor: 50, quoteAmountInrPaise: 50 },
      });
      await expect(intent(t.service)).rejects.toThrow('Amount below minimum');
    });
  });

  describe('live orders', () => {
    it('reuses a live order for the same quote version and credits choice', async () => {
      const t = setup({ live: liveOrder() });
      const out = await intent(t.service, false);
      expect(out.razorpayOrderId).toBe('order_live');
      expect(t.tx.paymentOrder.create).not.toHaveBeenCalled();
      expect(t.gateway.orders.size).toBe(0);
    });

    it('supersedes the live order and releases its credits when the quote version changed', async () => {
      const t = setup({ live: liveOrder({ quoteVersion: 2 }) });
      await intent(t.service);
      expect(t.tx.paymentOrder.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: expect.objectContaining({ id: 'o-live' }) }),
      );
      expect(t.credits.release).toHaveBeenCalledWith(t.tx, 'o-live');
      expect(t.tx.paymentOrder.create).toHaveBeenCalled();
    });

    it('supersedes the live order when the client flips the credits choice', async () => {
      const t = setup({ live: liveOrder({ creditsAppliedPaise: 1_000 }) });
      await intent(t.service, false);
      expect(t.credits.release).toHaveBeenCalledWith(t.tx, 'o-live');
      expect(t.tx.paymentOrder.create).toHaveBeenCalled();
    });

    it('409 while another request is still preparing its order', async () => {
      const t = setup({ live: liveOrder({ razorpayOrderId: 'pending_x', createdAt: new Date() }) });
      await expect(intent(t.service)).rejects.toBeInstanceOf(ConflictException);
      expect(t.tx.paymentOrder.create).not.toHaveBeenCalled();
    });

    it('replaces an abandoned pending order', async () => {
      const old = new Date(Date.now() - PENDING_ORDER_GRACE_MS - 1_000);
      const t = setup({ live: liveOrder({ razorpayOrderId: 'pending_x', createdAt: old }) });
      await intent(t.service);
      expect(t.credits.release).toHaveBeenCalledWith(t.tx, 'o-live');
      expect(t.tx.paymentOrder.create).toHaveBeenCalled();
    });
  });

  describe('Razorpay failure (E11)', () => {
    it('supersedes the order, releases credits and answers 503 with a generic message', async () => {
      const t = setup({ balance: 9_000_000 });
      t.gateway.failNext = new GatewayError(
        'boom: secret provider detail',
        false,
        'GATEWAY_TIMEOUT',
      );
      const err = await intent(t.service, true).catch((e) => e);

      expect(err).toBeInstanceOf(ServiceUnavailableException);
      expect(err.message).toBe('Payment provider unavailable, please retry');
      expect(err.message).not.toMatch(/secret|boom/);
      const created = t.tx.paymentOrder.create.mock.calls[0][0].data;
      expect(t.tx.paymentOrder.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: created.id }),
          data: expect.objectContaining({ status: 'SUPERSEDED' }),
        }),
      );
      expect(t.credits.release).toHaveBeenCalledWith(t.tx, created.id);
      expect(t.prisma.paymentOrder.update).not.toHaveBeenCalled();
    });

    it('treats a Razorpay order with a different amount as a failure', async () => {
      const t = setup();
      jest.spyOn(t.gateway, 'createOrder').mockImplementation(async (i) => ({
        id: 'order_bad',
        amount: i.amountMinor - 1,
        currency: i.currency,
        receipt: i.receipt,
        status: 'created',
      }));
      await expect(intent(t.service)).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(t.prisma.paymentOrder.update).not.toHaveBeenCalled();
    });
  });
});

describe('CheckoutService.supersedeOrder / supersedeLiveOrdersForProject', () => {
  it('does nothing when the order is no longer live (e.g. it was paid)', async () => {
    const t = setup();
    t.tx.paymentOrder.updateMany.mockResolvedValue({ count: 0 });
    const done = await t.service.supersedeOrder(t.tx as never, { id: 'o1' }, 'QUOTE_UPDATED');
    expect(done).toBe(false);
    expect(t.credits.release).not.toHaveBeenCalled();
    expect(t.audit.record).not.toHaveBeenCalled();
  });

  it('only ever supersedes CREATED/ATTEMPTED orders', async () => {
    const t = setup();
    await t.service.supersedeOrder(t.tx as never, { id: 'o1' }, 'QUOTE_UPDATED');
    expect(t.tx.paymentOrder.updateMany).toHaveBeenCalledWith({
      where: { id: 'o1', status: { in: ['CREATED', 'ATTEMPTED'] } },
      data: { status: 'SUPERSEDED', supersededAt: expect.any(Date) },
    });
  });

  it('supersedes every live order of a project and counts them', async () => {
    const t = setup();
    t.tx.paymentOrder.findMany.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
    const n = await t.service.supersedeLiveOrdersForProject(
      t.tx as never,
      PROJECT_ID,
      'PROJECT_CANCELLED',
    );
    expect(n).toBe(2);
    expect(t.credits.release).toHaveBeenCalledTimes(2);
  });
});

describe('CheckoutService.getSummary', () => {
  it("uses the admin-set cap and the client's balance", async () => {
    const t = setup();
    t.prisma.project.findFirst.mockResolvedValue({
      ...baseProject(),
      quoteNote: null,
    });
    t.businessConfig.get.mockResolvedValue(1_000);
    const out = await t.service.getSummary(USER, PROJECT_ID);
    expect(out.credits).toEqual({
      balancePaise: 50_000,
      maxApplicableMinor: 125_000,
      applicableMinor: 50_000,
    });
  });

  it("404 for a project that is not the caller's", async () => {
    const t = setup({ project: null });
    await expect(t.service.getSummary(USER, PROJECT_ID)).rejects.toBeInstanceOf(NotFoundException);
    expect(t.prisma.project.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: PROJECT_ID, clientId: 'c1' } }),
    );
  });
});
