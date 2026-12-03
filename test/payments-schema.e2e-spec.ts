/**
 * PAY-03 integration test: proves the raw-SQL guards from spec §6.4 against a REAL Postgres.
 * Runs only when TEST_DATABASE_URL points at an empty/disposable database that has had
 * `prisma migrate deploy` applied. Skipped otherwise (CI without a DB stays green).
 */
import { PrismaClient } from '@prisma/client';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

d('payments schema guards (PAY-03)', () => {
  let db: PrismaClient;
  let clientId: string;
  let projectId: string;
  const u = () => `t${Date.now()}${Math.floor(Math.random() * 1e6)}`;

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    const user = await db.user.create({ data: { email: `${u()}@test.dev` } });
    clientId = user.id;
    const p = await db.project.create({
      data: {
        projectCode: u(),
        clientId,
        category: 'OTHER',
        title: 't',
        outcomeDescription: 't',
        status: 'AWAITING_PAYMENT',
      },
    });
    projectId = p.id;
  });
  afterAll(async () => db.$disconnect());

  const expectBlocked = (p: Promise<unknown>, msg: RegExp) => expect(p).rejects.toThrow(msg);

  it('transactions are append-only', async () => {
    const t = await db.ledgerTransaction.create({
      data: {
        type: 'CLIENT_PAYMENT',
        direction: 'IN',
        amountMinor: 100,
        currency: 'INR',
        inrEquivalentPaise: 100,
      },
    });
    await expectBlocked(
      db.ledgerTransaction.update({ where: { id: t.id }, data: { memo: 'x' } }),
      /append-only/,
    );
    await expectBlocked(db.ledgerTransaction.delete({ where: { id: t.id } }), /append-only/);
  });

  it('credits_ledger and audit_logs are append-only', async () => {
    const c = await db.creditLedgerEntry.create({
      data: {
        clientId,
        type: 'REFERRAL_EARNED',
        amountPaise: 100,
        balanceAfterPaise: 100,
        reason: 't',
      },
    });
    await expectBlocked(db.creditLedgerEntry.delete({ where: { id: c.id } }), /append-only/);
    const a = await db.auditLog.create({ data: { action: 'T', targetType: 'T' } });
    await expectBlocked(
      db.auditLog.update({ where: { id: a.id }, data: { action: 'X' } }),
      /append-only/,
    );
  });

  it('duplicate (type, providerRef) is rejected', async () => {
    const data = {
      type: 'CLIENT_PAYMENT' as const,
      direction: 'IN' as const,
      amountMinor: 1,
      currency: 'INR' as const,
      inrEquivalentPaise: 1,
      providerRef: `pay_${u()}`,
    };
    await db.ledgerTransaction.create({ data });
    await expect(db.ledgerTransaction.create({ data })).rejects.toThrow();
  });

  it('CHECK constraints reject bad rows', async () => {
    await expect(
      db.ledgerTransaction.create({
        data: {
          type: 'CLIENT_PAYMENT',
          direction: 'IN',
          amountMinor: 2_000_000_001,
          currency: 'INR',
          inrEquivalentPaise: 1,
        },
      }),
    ).rejects.toThrow();
    const id = u();
    await expect(
      db.paymentOrder.create({
        data: {
          projectId,
          clientId,
          quoteVersion: 1,
          currency: 'INR',
          quoteAmountMinor: 1000,
          quoteAmountInrPaise: 1000,
          creditsAppliedMinor: 100,
          payableMinor: 100,
          razorpayOrderId: `o_${id}`,
          receipt: id,
          idempotencyKey: id,
        },
      }),
    ).rejects.toThrow(); // payable + credits != quote
    await expect(
      db.refund.create({
        data: {
          projectId,
          paymentId: projectId,
          kind: 'FULL',
          currency: 'INR',
          amountMinor: 0,
          reason: 'x',
        },
      }),
    ).rejects.toThrow();
    await expect(
      db.payout.create({
        data: { kind: 'PROJECT', doerId: clientId, grossPaise: 0, eligibleAt: new Date() },
      }),
    ).rejects.toThrow();
  });

  it('only one live payment order per project', async () => {
    const mk = (status: 'CREATED' | 'SUPERSEDED') => {
      const id = u();
      return db.paymentOrder.create({
        data: {
          projectId,
          clientId,
          quoteVersion: 1,
          currency: 'INR',
          quoteAmountMinor: 1000,
          quoteAmountInrPaise: 1000,
          payableMinor: 1000,
          razorpayOrderId: `o_${id}`,
          receipt: id,
          idempotencyKey: id,
          status,
        },
      });
    };
    await mk('CREATED');
    await expect(mk('CREATED')).rejects.toThrow();
    await expect(mk('SUPERSEDED')).resolves.toBeDefined();
  });

  it('one initial payout per project_doer; retries allowed', async () => {
    const pd = await db.projectDoer.create({
      data: {
        projectId,
        doerId: clientId,
        discipline: 'x',
        payoutAmountInr: 1000,
        offerExpiresAt: new Date(Date.now() + 3_600_000),
      },
    });
    const base = {
      kind: 'PROJECT' as const,
      doerId: clientId,
      projectDoerId: pd.id,
      grossPaise: 1000,
      eligibleAt: new Date(),
    };
    const first = await db.payout.create({ data: base });
    await expect(db.payout.create({ data: base })).rejects.toThrow();
    await expect(
      db.payout.create({ data: { ...base, retryOfId: first.id } }),
    ).resolves.toBeDefined();
  });

  it('payout amounts freeze after execution; payouts cannot be deleted', async () => {
    const p = await db.payout.create({
      data: {
        kind: 'BALANCE_SETTLEMENT',
        doerId: clientId,
        grossPaise: 500,
        eligibleAt: new Date(),
      },
    });
    await expect(
      db.payout.update({ where: { id: p.id }, data: { grossPaise: 600 } }),
    ).resolves.toBeDefined(); // still AWAITING_EXECUTION
    await db.payout.update({ where: { id: p.id }, data: { status: 'PROCESSING' } });
    await expectBlocked(
      db.payout.update({ where: { id: p.id }, data: { grossPaise: 700 } }),
      /immutable/,
    );
    await expectBlocked(db.payout.delete({ where: { id: p.id } }), /cannot be deleted/);
  });

  it('invoices are immutable except pdf_storage_key set once', async () => {
    const n = u();
    const inv = await db.invoice.create({
      data: {
        number: n.slice(0, 16),
        type: 'TAX_INVOICE',
        financialYear: '2026-27',
        sequence: Math.floor(Math.random() * 1e9),
        projectId,
        clientId,
        currency: 'INR',
        taxableMinor: 100,
        totalMinor: 118,
        amountPaidMinor: 118,
        sacCode: '998',
        billingSnapshot: {},
        supplierSnapshot: {},
      },
    });
    await expectBlocked(
      db.invoice.update({ where: { id: inv.id }, data: { totalMinor: 1 } }),
      /immutable/,
    );
    await db.invoice.update({ where: { id: inv.id }, data: { pdfStorageKey: 'k1' } });
    await expectBlocked(
      db.invoice.update({ where: { id: inv.id }, data: { pdfStorageKey: 'k2' } }),
      /immutable/,
    );
    await expectBlocked(db.invoice.delete({ where: { id: inv.id } }), /immutable/);
  });

  it('negative balances are rejected', async () => {
    await expect(
      db.clientProfile.create({
        data: { userId: clientId, referralCode: u(), creditBalanceInr: -1 },
      }),
    ).rejects.toThrow();
  });
});
