import { Prisma } from '@prisma/client';
import { InvalidAuditRecordError, MoneyAuditService } from './money-audit.service';
import { InvalidOutboxEventError, OUTBOX_EVENT_TYPES, OutboxService } from './outbox.service';
import { isSensitiveKey, SensitiveDataError, toSafeJson } from './sensitive-keys';
import { NotInTransactionError, Tx } from './tx';

function makeTx() {
  const auditLog = { create: jest.fn(async ({ data }) => ({ id: 'a1', ...data })) };
  const outboxEvent = { create: jest.fn(async ({ data }) => ({ id: 'o1', ...data })) };
  return { tx: { auditLog, outboxEvent } as unknown as Tx, auditLog, outboxEvent };
}

describe('sensitive keys', () => {
  it.each([
    'password',
    'passwordHash',
    'JWT_SECRET',
    'refreshToken',
    'x-razorpay-signature',
    'payoutDetailsEncrypted',
    'details_encrypted',
    'accountNumber',
    'account',
    'ifsc',
    'vpa',
    'upiId',
    'pan',
    'panNumber',
    'email',
    'contactEmail',
    'phone',
    'cardNumber',
    'cvv',
  ])('flags %s', (key) => {
    expect(isSensitiveKey(key)).toBe(true);
  });

  it.each(['projectId', 'amountMinor', 'currency', 'invoiceNumber', 'company', 'status'])(
    'allows %s',
    (key) => {
      expect(isSensitiveKey(key)).toBe(false);
    },
  );

  it('converts BigInt, Date and Decimal to JSON-safe strings and drops undefined', () => {
    const when = new Date('2026-12-06T10:00:00Z');
    expect(
      toSafeJson(
        {
          gross: 12n,
          at: when,
          rate: new Prisma.Decimal('105.23456789'),
          skip: undefined,
          list: [1, 'a', true, null],
        },
        'reject',
      ),
    ).toEqual({
      gross: '12',
      at: '2026-12-06T10:00:00.000Z',
      rate: '105.23456789',
      list: [1, 'a', true, null],
    });
  });

  it('redacts or rejects nested sensitive keys', () => {
    const value = { doer: { id: 'd1', bank: { accountNumber: '5010', ifsc: 'HDFC' } } };
    expect(toSafeJson(value, 'redact')).toEqual({
      doer: { id: 'd1', bank: { accountNumber: '[REDACTED]', ifsc: '[REDACTED]' } },
    });
    expect(() => toSafeJson(value, 'reject')).toThrow('$.doer.bank.accountNumber');
  });

  it('allows the same object twice but rejects cycles, functions and non-finite numbers', () => {
    const shared = { a: 1 };
    expect(toSafeJson({ x: shared, y: [shared] }, 'reject')).toEqual({
      x: { a: 1 },
      y: [{ a: 1 }],
    });

    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => toSafeJson(cyclic, 'redact')).toThrow('circular');
    expect(() => toSafeJson({ f: () => 1 }, 'redact')).toThrow('unsupported type');
    expect(() => toSafeJson({ n: NaN }, 'redact')).toThrow('not a finite number');
    expect(() => toSafeJson(Infinity, 'redact')).toThrow(SensitiveDataError);
  });
});

describe('MoneyAuditService', () => {
  const audit = new MoneyAuditService();

  it('writes who, what, target, redacted before/after and IP', async () => {
    const { tx, auditLog } = makeTx();
    await audit.record(tx, {
      actor: { id: 'qqd-1', role: 'QQD' },
      action: 'refund.execute',
      targetType: 'refund',
      targetId: 'r1',
      before: { status: 'RECOMMENDED', amountMinor: 5000 },
      after: { status: 'PROCESSING', payoutDetailsEncrypted: 'v1.k1…' },
      ip: '203.0.113.9',
    });
    expect(auditLog.create).toHaveBeenCalledWith({
      data: {
        actorId: 'qqd-1',
        role: 'QQD',
        action: 'refund.execute',
        targetType: 'refund',
        targetId: 'r1',
        beforeJson: { status: 'RECOMMENDED', amountMinor: 5000 },
        afterJson: { status: 'PROCESSING', payoutDetailsEncrypted: '[REDACTED]' },
        ip: '203.0.113.9',
      },
    });
  });

  it('records system actions with role SYSTEM and DB NULLs for missing fields', async () => {
    const { tx, auditLog } = makeTx();
    await audit.record(tx, {
      actor: null,
      action: 'payout.auto_release',
      targetType: 'payout',
      ip: 'x'.repeat(100),
    });
    expect(auditLog.create.mock.calls[0][0].data).toMatchObject({
      actorId: null,
      role: 'SYSTEM',
      targetId: null,
      beforeJson: Prisma.DbNull,
      afterJson: Prisma.DbNull,
      ip: 'x'.repeat(64),
    });
  });

  it('stores a null IP and explicit null before/after as DB NULL', async () => {
    const { tx, auditLog } = makeTx();
    await audit.record(tx, {
      actor: null,
      action: 'payout.auto_release',
      targetType: 'payout',
      before: null,
      after: { status: 'RELEASED' },
    });
    expect(auditLog.create.mock.calls[0][0].data).toMatchObject({
      beforeJson: Prisma.DbNull,
      afterJson: { status: 'RELEASED' },
      ip: null,
    });
  });

  it.each([
    ['action without a dot', { action: 'refund' }, 'area.verb'],
    ['uppercase action', { action: 'Refund.Execute' }, 'area.verb'],
    ['non-string action', { action: 7 }, 'area.verb'],
    ['bad target type', { targetType: 'Refund Row' }, 'lowercase identifier'],
    ['non-string target type', { targetType: null }, 'lowercase identifier'],
  ])('rejects %s', async (_label, override, message) => {
    const { tx } = makeTx();
    const entry = { actor: null, action: 'refund.execute', targetType: 'refund', ...override };
    await expect(audit.record(tx, entry as never)).rejects.toThrow(InvalidAuditRecordError);
    await expect(audit.record(tx, entry as never)).rejects.toThrow(message);
  });

  it('refuses to run outside a transaction', async () => {
    await expect(
      audit.record({ $transaction: jest.fn() } as never, {
        actor: null,
        action: 'a.b',
        targetType: 'x',
      }),
    ).rejects.toBeInstanceOf(NotInTransactionError);
  });
});

describe('OutboxService', () => {
  const outbox = new OutboxService();

  it('stores a known event with its aggregate id and safe payload', async () => {
    const { tx, outboxEvent } = makeTx();
    await outbox.enqueue(tx, 'payment.confirmed', ' p1 ', { projectId: 'p1', invoiceId: 'i1' });
    expect(outboxEvent.create).toHaveBeenCalledWith({
      data: {
        eventType: 'payment.confirmed',
        aggregateId: 'p1',
        payload: { projectId: 'p1', invoiceId: 'i1' },
      },
    });
  });

  it('can delay delivery', async () => {
    const { tx, outboxEvent } = makeTx();
    const later = new Date('2026-12-07T00:00:00Z');
    await outbox.enqueue(
      tx,
      'ops.alert',
      'p1',
      { code: 'X', severity: 'HIGH' },
      { availableAt: later },
    );
    expect(outboxEvent.create.mock.calls[0][0].data.availableAt).toBe(later);
  });

  it('includes every event from spec §5.4', () => {
    expect(OUTBOX_EVENT_TYPES).toEqual(
      expect.arrayContaining(['payment.confirmed', 'refund.completed', 'payout.sent', 'ops.alert']),
    );
  });

  it.each([
    ['an unknown event type', ['payment.done', 'p1', {}], 'Unknown outbox event type'],
    ['a blank aggregate id', ['payment.failed', '  ', {}], 'aggregateId is required'],
    ['a non-string aggregate id', ['payment.failed', 5, {}], 'aggregateId is required'],
    ['an array payload', ['payment.failed', 'p1', []], 'must be an object'],
    ['a null payload', ['payment.failed', 'p1', null], 'must be an object'],
    ['a PII payload', ['payment.failed', 'p1', { email: 'a@b.c' }], '$.email'],
    ['an oversized payload', ['payment.failed', 'p1', { note: 'x'.repeat(9000) }], 'too large'],
  ])('rejects %s', async (_label, args, message) => {
    const { tx, outboxEvent } = makeTx();
    const [type, id, payload] = args as [never, string, never];
    const err = await outbox.enqueue(tx, type, id, payload).catch((e) => e);
    expect(err).toBeInstanceOf(InvalidOutboxEventError);
    expect(err.message).toContain(message);
    expect(outboxEvent.create).not.toHaveBeenCalled();
  });

  it('refuses to run outside a transaction', async () => {
    await expect(
      outbox.enqueue({ $transaction: jest.fn() } as never, 'payment.failed', 'p1', {}),
    ).rejects.toBeInstanceOf(NotInTransactionError);
  });
});
