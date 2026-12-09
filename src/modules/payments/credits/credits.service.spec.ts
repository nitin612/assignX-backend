import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CreditHoldAlreadyExistsError,
  CreditsAlreadyConsumedError,
  CreditsService,
  InsufficientCreditsError,
} from './credits.service';
import { NotInTransactionError, Tx } from '../ledger/tx';
import { PrismaService } from '../../../database/prisma/prisma.service';

const CLIENT = '11111111-1111-4111-8111-111111111111';
const ORDER = '22222222-2222-4222-8222-222222222222';

function makeTx(opts: { updateRows?: { credit_balance_inr: number }[] } = {}) {
  const creditLedgerEntry = {
    findUnique: jest.fn().mockResolvedValue(null),
    create: jest.fn(async ({ data }) => ({ id: 'ledger-1', ...data })),
  };
  const clientProfile = { findUnique: jest.fn().mockResolvedValue({ creditBalanceInr: 700 }) };
  const paymentOrder = { findUnique: jest.fn().mockResolvedValue({ status: 'SUPERSEDED' }) };
  const $queryRaw = jest.fn().mockResolvedValue(opts.updateRows ?? [{ credit_balance_inr: 4_000 }]);
  return {
    tx: { creditLedgerEntry, clientProfile, paymentOrder, $queryRaw } as unknown as Tx,
    creditLedgerEntry,
    clientProfile,
    paymentOrder,
    $queryRaw,
  };
}

const makeService = (prisma: unknown = {}, webUrl?: string) =>
  new CreditsService(
    prisma as PrismaService,
    { get: jest.fn().mockReturnValue(webUrl) } as unknown as ConfigService,
  );

describe('CreditsService.hold', () => {
  const service = makeService();

  it('decrements the balance and writes a negative HOLD row with the new balance', async () => {
    const { tx, creditLedgerEntry, $queryRaw } = makeTx();
    const result = await service.hold(tx, CLIENT, 1_000, ORDER, 'project-1');

    expect($queryRaw).toHaveBeenCalledTimes(1);
    expect(creditLedgerEntry.create).toHaveBeenCalledWith({
      data: {
        clientId: CLIENT,
        type: 'HOLD',
        amountPaise: -1_000,
        balanceAfterPaise: 4_000,
        projectId: 'project-1',
        paymentOrderId: ORDER,
        reason: `Credits reserved for payment order ${ORDER}`,
      },
    });
    expect(result).toEqual({
      ledgerEntryId: 'ledger-1',
      amountPaise: 1_000,
      balanceAfterPaise: 4_000,
    });
  });

  it('refuses when the guarded UPDATE matches no row (not enough credits) and writes no ledger row', async () => {
    const { tx, creditLedgerEntry } = makeTx({ updateRows: [] });
    await expect(service.hold(tx, CLIENT, 1_000, ORDER)).rejects.toMatchObject({
      name: 'InsufficientCreditsError',
      requestedPaise: 1_000,
      availablePaise: 700,
    });
    expect(creditLedgerEntry.create).not.toHaveBeenCalled();
  });

  it('is a 404 when the client has no profile', async () => {
    const { tx, clientProfile } = makeTx({ updateRows: [] });
    clientProfile.findUnique.mockResolvedValue(null);
    await expect(service.hold(tx, CLIENT, 1_000, ORDER)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('refuses a second hold for the same order before touching the balance', async () => {
    const { tx, creditLedgerEntry, $queryRaw } = makeTx();
    creditLedgerEntry.findUnique.mockResolvedValue({ id: 'existing' });
    await expect(service.hold(tx, CLIENT, 1_000, ORDER)).rejects.toBeInstanceOf(
      CreditHoldAlreadyExistsError,
    );
    expect($queryRaw).not.toHaveBeenCalled();
  });

  it.each([0, -5, 1.5, NaN, Number.MAX_SAFE_INTEGER + 1])(
    'rejects an invalid amount (%p)',
    async (bad) => {
      const { tx, $queryRaw } = makeTx();
      await expect(service.hold(tx, CLIENT, bad, ORDER)).rejects.toBeInstanceOf(RangeError);
      expect($queryRaw).not.toHaveBeenCalled();
    },
  );

  it('rejects the root Prisma client (must be inside a transaction)', async () => {
    const root = { $transaction: jest.fn() } as unknown as Tx;
    await expect(service.hold(root, CLIENT, 100, ORDER)).rejects.toBeInstanceOf(
      NotInTransactionError,
    );
  });

  it('InsufficientCreditsError is a 409 so checkout can recompute', () => {
    expect(new InsufficientCreditsError(10, 5).getStatus()).toBe(409);
  });
});

describe('CreditsService.release', () => {
  const service = makeService();
  const holdRow = { clientId: CLIENT, amountPaise: -1_000, projectId: 'project-1' };

  /** findUnique is called for HOLD, then HOLD_RELEASE. */
  function withHold(tx: ReturnType<typeof makeTx>, release: unknown = null) {
    tx.creditLedgerEntry.findUnique.mockImplementation(
      async ({ where }: { where: { type_paymentOrderId: { type: string } } }) =>
        where.type_paymentOrderId.type === 'HOLD' ? holdRow : release,
    );
  }

  it('puts the held credits back and writes a positive HOLD_RELEASE row', async () => {
    const t = makeTx({ updateRows: [{ credit_balance_inr: 5_000 }] });
    withHold(t);
    const result = await service.release(t.tx, ORDER);

    expect(t.$queryRaw).toHaveBeenCalledTimes(2); // lock, then increment
    expect(t.creditLedgerEntry.create).toHaveBeenCalledWith({
      data: {
        clientId: CLIENT,
        type: 'HOLD_RELEASE',
        amountPaise: 1_000,
        balanceAfterPaise: 5_000,
        projectId: 'project-1',
        paymentOrderId: ORDER,
        reason: `Credits released for payment order ${ORDER}`,
      },
    });
    expect(result).toEqual({ released: true, amountPaise: 1_000, balanceAfterPaise: 5_000 });
  });

  it('does nothing for an order that never held credits', async () => {
    const t = makeTx();
    const result = await service.release(t.tx, ORDER);
    expect(result).toEqual({ released: false, amountPaise: 0, balanceAfterPaise: null });
    expect(t.$queryRaw).not.toHaveBeenCalled();
    expect(t.creditLedgerEntry.create).not.toHaveBeenCalled();
  });

  it('is idempotent: a second release changes nothing', async () => {
    const t = makeTx();
    withHold(t, { balanceAfterPaise: 5_000 });
    const result = await service.release(t.tx, ORDER);
    expect(result.released).toBe(false);
    expect(t.$queryRaw).toHaveBeenCalledTimes(1); // only the lock, no increment
    expect(t.creditLedgerEntry.create).not.toHaveBeenCalled();
  });

  it('refuses to release credits of a PAID order (they are spent)', async () => {
    const t = makeTx();
    withHold(t);
    t.paymentOrder.findUnique.mockResolvedValue({ status: 'PAID' });
    await expect(service.release(t.tx, ORDER)).rejects.toBeInstanceOf(CreditsAlreadyConsumedError);
    expect(t.creditLedgerEntry.create).not.toHaveBeenCalled();
  });

  it('rejects the root Prisma client', async () => {
    const root = { $transaction: jest.fn() } as unknown as Tx;
    await expect(service.release(root, ORDER)).rejects.toBeInstanceOf(NotInTransactionError);
  });
});

describe('CreditsService.getOverview', () => {
  function makePrisma(
    rows: unknown[],
    total = rows.length,
    profile: unknown = {
      creditBalanceInr: 50_000,
      referralCode: 'AX-3F9A1C',
    },
  ) {
    return {
      clientProfile: { findUnique: jest.fn().mockResolvedValue(profile) },
      creditLedgerEntry: {
        count: jest.fn().mockResolvedValue(total),
        findMany: jest.fn().mockResolvedValue(rows),
      },
    };
  }
  const row = (type: string, amountPaise: number) => ({
    id: `id-${type}`,
    clientId: CLIENT,
    type,
    amountPaise,
    balanceAfterPaise: 50_000,
    projectId: null,
    paymentOrderId: 'secret-order',
    refundId: 'secret-refund',
    referralId: 'secret-referral',
    reason: 'internal admin note: goodwill for ticket #1234',
    actorId: 'admin-1',
    createdAt: new Date('2026-12-09T10:00:00Z'),
  });

  it('returns balance, referral code + link and a friendly ledger', async () => {
    const prisma = makePrisma([row('REFERRAL_EARNED', 20_000), row('HOLD', -10_000)], 2);
    const out = await makeService(prisma, 'https://app.example.com/').getOverview(CLIENT, 1, 20);

    expect(out.balancePaise).toBe(50_000);
    expect(out.balanceInr).toBe('500.00');
    expect(out.referral).toEqual({
      code: 'AX-3F9A1C',
      link: 'https://app.example.com/signup?ref=AX-3F9A1C',
    });
    expect(out.ledger.items.map((i) => i.kind)).toEqual(['EARNED', 'REDEEMED']);
    expect(out.ledger).toMatchObject({ page: 1, limit: 20, total: 2, totalPages: 1 });
  });

  it('maps every entry type to a client-facing kind', async () => {
    const types = ['REFERRAL_EARNED', 'HOLD', 'HOLD_RELEASE', 'REFUND_RETURN', 'ADJUSTMENT'];
    const prisma = makePrisma(types.map((t) => row(t, 1)));
    const out = await makeService(prisma).getOverview(CLIENT, 1, 20);
    expect(out.ledger.items.map((i) => i.kind)).toEqual([
      'EARNED',
      'REDEEMED',
      'RETURNED',
      'RETURNED',
      'ADJUSTMENT',
    ]);
  });

  it('never leaks internal fields (reason, actor, order/refund/referral ids)', async () => {
    const prisma = makePrisma([row('ADJUSTMENT', 500)]);
    const out = await makeService(prisma).getOverview(CLIENT, 1, 20);
    const item = out.ledger.items[0];
    expect(Object.keys(item).sort()).toEqual(
      [
        'amountPaise',
        'balanceAfterPaise',
        'createdAt',
        'description',
        'id',
        'kind',
        'projectId',
      ].sort(),
    );
    expect(JSON.stringify(out)).not.toMatch(/secret|internal admin note|admin-1/);
  });

  it('queries only this client, newest first, with the right page window', async () => {
    const prisma = makePrisma([], 45);
    const out = await makeService(prisma).getOverview(CLIENT, 3, 10);
    expect(prisma.creditLedgerEntry.findMany).toHaveBeenCalledWith({
      where: { clientId: CLIENT },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: 20,
      take: 10,
    });
    expect(out.ledger.totalPages).toBe(5);
  });

  it('gives a new client an empty ledger and zero balance', async () => {
    const prisma = makePrisma([], 0, { creditBalanceInr: 0, referralCode: 'AX-AAAAAA' });
    const out = await makeService(prisma).getOverview(CLIENT, 1, 20);
    expect(out.balancePaise).toBe(0);
    expect(out.balanceInr).toBe('0.00');
    expect(out.ledger).toMatchObject({ items: [], total: 0, totalPages: 0 });
  });

  it('is a 404 when the user has no client profile', async () => {
    const prisma = makePrisma([], 0, null);
    await expect(makeService(prisma).getOverview(CLIENT, 1, 20)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('falls back to a default web URL and encodes the code', async () => {
    const prisma = makePrisma([], 0, { creditBalanceInr: 0, referralCode: 'A B&C' });
    const out = await makeService(prisma, undefined).getOverview(CLIENT, 1, 20);
    expect(out.referral.link).toBe('http://localhost:3000/signup?ref=A%20B%26C');
  });
});
