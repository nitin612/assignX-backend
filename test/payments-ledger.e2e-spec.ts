/**
 * PAY-05 integration test against a REAL Postgres: transaction enforcement, rollback, duplicate
 * protection under concurrency, reversals, DB triggers and audited config writes.
 *
 * Runs only when TEST_DATABASE_URL points at a disposable database with `prisma migrate deploy`
 * applied (ledger and audit rows are append-only and can never be cleaned up). Skipped otherwise.
 */
import { PrismaClient } from '@prisma/client';
import { BusinessConfigService } from '../src/modules/payments/ledger/business-config.service';
import {
  DuplicateLedgerEntryError,
  LedgerEntryAlreadyReversedError,
  LedgerService,
} from '../src/modules/payments/ledger/ledger.service';
import { MoneyAuditService } from '../src/modules/payments/ledger/money-audit.service';
import { OutboxService } from '../src/modules/payments/ledger/outbox.service';
import { NotInTransactionError } from '../src/modules/payments/ledger/tx';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

d('payments ledger, audit, outbox and config (PAY-05)', () => {
  let db: PrismaClient;
  let adminId: string;
  const ledger = new LedgerService();
  const audit = new MoneyAuditService();
  const outbox = new OutboxService();
  const u = () => `t${Date.now()}${Math.floor(Math.random() * 1e6)}`;

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    adminId = (await db.user.create({ data: { email: `${u()}@test.dev`, role: 'ADMIN' } })).id;
  });
  afterAll(async () => db.$disconnect());

  const payment = (providerRef: string) => ({
    type: 'CLIENT_PAYMENT' as const,
    amountMinor: 1_999,
    currency: 'GBP' as const,
    fxRate: '105.23456789',
    provider: 'RAZORPAY' as const,
    providerRef,
  });

  it('accepts a real interactive-transaction client and rejects the root client', async () => {
    await expect(ledger.post(db as never, payment(`pay_${u()}`))).rejects.toBeInstanceOf(
      NotInTransactionError,
    );
    const ref = `pay_${u()}`;
    const row = await db.$transaction((tx) => ledger.post(tx, payment(ref)));
    expect(row).toMatchObject({ direction: 'IN', inrEquivalentPaise: 210_364 });
    expect(row.fxRate?.toFixed(8)).toBe('105.23456789');
  });

  it('rolls back ledger, audit and outbox together when the transaction fails', async () => {
    const ref = `pay_${u()}`;
    await expect(
      db.$transaction(async (tx) => {
        await ledger.post(tx, payment(ref));
        await audit.record(tx, { actor: null, action: 'payment.apply', targetType: 'payment' });
        await outbox.enqueue(tx, 'payment.confirmed', ref, { ref });
        throw new Error('invoice numbering failed');
      }),
    ).rejects.toThrow('invoice numbering failed');

    expect(await db.ledgerTransaction.count({ where: { providerRef: ref } })).toBe(0);
    expect(await db.outboxEvent.count({ where: { aggregateId: ref } })).toBe(0);
  });

  it('commits ledger, audit and outbox together when it succeeds', async () => {
    const ref = `pay_${u()}`;
    await db.$transaction(async (tx) => {
      await ledger.post(tx, payment(ref));
      await audit.record(tx, {
        actor: { id: adminId, role: 'ADMIN' },
        action: 'payment.apply',
        targetType: 'payment',
        targetId: null,
        after: { ref, accountNumber: '5010' },
      });
      await outbox.enqueue(tx, 'payment.confirmed', ref, { ref });
    });
    const event = await db.outboxEvent.findFirstOrThrow({ where: { aggregateId: ref } });
    expect(event).toMatchObject({ eventType: 'payment.confirmed', status: 'PENDING' });
    const log = await db.auditLog.findFirstOrThrow({
      where: { actorId: adminId, action: 'payment.apply' },
    });
    expect(log.afterJson).toEqual({ ref, accountNumber: '[REDACTED]' });
  });

  it('books a replayed provider event only once, even when both arrive at the same time', async () => {
    const ref = `pay_${u()}`;
    const results = await Promise.allSettled(
      [1, 2].map(() => db.$transaction((tx) => ledger.post(tx, payment(ref)))),
    );
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(DuplicateLedgerEntryError);
    expect(await db.ledgerTransaction.count({ where: { providerRef: ref } })).toBe(1);

    // A later replay is caught by the pre-check, without aborting the caller's transaction.
    await db.$transaction(async (tx) => {
      await expect(ledger.post(tx, payment(ref))).rejects.toBeInstanceOf(DuplicateLedgerEntryError);
      await outbox.enqueue(tx, 'ops.alert', ref, { code: 'DUPLICATE_EVENT', severity: 'LOW' });
    });
    expect(await db.outboxEvent.count({ where: { aggregateId: ref } })).toBe(1);
  });

  it('reverses an entry once; the ledger itself stays unchanged', async () => {
    const ref = `pay_${u()}`;
    const original = await db.$transaction((tx) => ledger.post(tx, payment(ref)));
    const reversal = await db.$transaction((tx) =>
      ledger.reverse(tx, original.id, 'Booked against the wrong project', {
        id: adminId,
        role: 'ADMIN',
      }),
    );
    expect(reversal).toMatchObject({
      type: 'REVERSAL',
      direction: 'OUT',
      amountMinor: original.amountMinor,
      inrEquivalentPaise: original.inrEquivalentPaise,
      reversalOfId: original.id,
      providerRef: null,
    });
    await expect(
      db.$transaction((tx) => ledger.reverse(tx, original.id, 'again')),
    ).rejects.toBeInstanceOf(LedgerEntryAlreadyReversedError);
    await expect(
      db.ledgerTransaction.update({ where: { id: original.id }, data: { memo: 'edited' } }),
    ).rejects.toThrow(/append-only/);
  });

  it('saves config changes with an audit row, and reads them back typed', async () => {
    const config = new BusinessConfigService(db as never, audit);
    await config.update(
      { id: adminId, role: 'ADMIN' },
      [
        { key: 'payout.slaHours', value: 12 },
        { key: 'tds.roundToRupee', value: false },
      ],
      '203.0.113.9',
    );
    await expect(config.get('payout.slaHours')).resolves.toBe(12);
    await expect(config.get('tds.roundToRupee')).resolves.toBe(false);

    const log = await db.auditLog.findFirstOrThrow({
      where: { actorId: adminId, action: 'payments.config_update' },
      orderBy: { createdAt: 'desc' },
    });
    expect(log).toMatchObject({ targetType: 'config', ip: '203.0.113.9' });
    expect(log.afterJson).toEqual({ 'payout.slaHours': 12, 'tds.roundToRupee': false });

    await config.update(
      { id: adminId, role: 'ADMIN' },
      [{ key: 'payout.slaHours', value: 24 }],
      null,
    );
    await expect(config.get('payout.slaHours')).resolves.toBe(24);
  });
});
