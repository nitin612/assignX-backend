import { LedgerEntryType, Prisma } from '@prisma/client';
import {
  DuplicateLedgerEntryError,
  InvalidLedgerEntryError,
  LEDGER_DIRECTIONS,
  LedgerEntryAlreadyReversedError,
  LedgerEntryNotFoundError,
  LedgerService,
  MAX_LEDGER_AMOUNT_MINOR,
} from './ledger.service';
import { NotInTransactionError, Tx } from './tx';

const uniqueViolation = () =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
  });

function makeTx() {
  const ledgerTransaction = {
    findUnique: jest.fn().mockResolvedValue(null),
    create: jest.fn(async ({ data }) => ({ id: 'new-id', createdAt: new Date(), ...data })),
  };
  return { tx: { ledgerTransaction } as unknown as Tx, ledgerTransaction };
}

const payment = {
  type: 'CLIENT_PAYMENT' as const,
  amountMinor: 250_000,
  currency: 'INR' as const,
  projectId: 'p1',
  userId: 'u1',
  provider: 'RAZORPAY' as const,
  providerRef: 'pay_123',
};

describe('LedgerService.post', () => {
  const ledger = new LedgerService();

  it('books an INR entry with direction derived from the type', async () => {
    const { tx, ledgerTransaction } = makeTx();
    await ledger.post(tx, payment);
    expect(ledgerTransaction.create).toHaveBeenCalledWith({
      data: {
        type: 'CLIENT_PAYMENT',
        direction: 'IN',
        projectId: 'p1',
        userId: 'u1',
        amountMinor: 250_000,
        currency: 'INR',
        inrEquivalentPaise: 250_000,
        fxRate: null,
        provider: 'RAZORPAY',
        providerRef: 'pay_123',
        actorId: null,
        actorRole: null,
        memo: null,
      },
    });
  });

  it('computes the INR equivalent for a foreign-currency entry and stores the exact rate', async () => {
    const { tx, ledgerTransaction } = makeTx();
    await ledger.post(tx, {
      ...payment,
      currency: 'GBP',
      amountMinor: 1_999,
      fxRate: '105.23456789',
      actor: { id: 'qqd-1', role: 'QQD' },
      memo: '  note  ',
    });
    const { data } = ledgerTransaction.create.mock.calls[0][0];
    expect(data).toMatchObject({
      inrEquivalentPaise: 210_364,
      fxRate: '105.23456789',
      actorId: 'qqd-1',
      actorRole: 'QQD',
      memo: 'note',
    });
  });

  it('keeps a provider-reported INR amount and normalises the rate text', async () => {
    const { tx, ledgerTransaction } = makeTx();
    await ledger.post(tx, {
      ...payment,
      currency: 'USD',
      amountMinor: 10_000,
      fxRate: { toFixed: () => '83.50000000' },
      inrEquivalentPaise: 834_900,
    });
    expect(ledgerTransaction.create.mock.calls[0][0].data).toMatchObject({
      inrEquivalentPaise: 834_900,
      fxRate: '83.50000000',
    });
  });

  it('formats rates below 1 with a leading zero', async () => {
    const { tx, ledgerTransaction } = makeTx();
    await ledger.post(tx, { ...payment, currency: 'USD', amountMinor: 100, fxRate: '0.5' });
    expect(ledgerTransaction.create.mock.calls[0][0].data.fxRate).toBe('0.50000000');
  });

  it('accepts a matching direction and an INR rate of exactly 1', async () => {
    const { tx } = makeTx();
    await expect(
      ledger.post(tx, { ...payment, direction: 'IN', fxRate: '1', inrEquivalentPaise: 250_000 }),
    ).resolves.toBeDefined();
  });

  it('allows entries without a provider reference (no duplicate check)', async () => {
    const { tx, ledgerTransaction } = makeTx();
    await ledger.post(tx, {
      type: 'RESERVE_HOLD',
      amountMinor: 500,
      currency: 'INR',
      providerRef: '   ',
    });
    expect(ledgerTransaction.findUnique).not.toHaveBeenCalled();
    expect(ledgerTransaction.create.mock.calls[0][0].data).toMatchObject({
      direction: 'NONE',
      providerRef: null,
      provider: null,
      projectId: null,
    });
  });

  it('has a direction for every type except REVERSAL', () => {
    const types = Object.values(LedgerEntryType).filter((t) => t !== 'REVERSAL');
    expect(Object.keys(LEDGER_DIRECTIONS).sort()).toEqual([...types].sort());
  });

  it.each([
    ['a direction that contradicts the type', { direction: 'OUT' }, 'must be booked as IN'],
    ['REVERSAL via post()', { type: 'REVERSAL' }, 'Unknown or unsupported'],
    ['zero', { amountMinor: 0 }, 'greater than zero'],
    ['a negative amount', { amountMinor: -1 }, 'non-negative integer'],
    ['a fraction', { amountMinor: 10.5 }, 'non-negative integer'],
    ['more than the DB limit', { amountMinor: MAX_LEDGER_AMOUNT_MINOR + 1 }, 'per-entry limit'],
    ['an INR entry with an FX rate', { fxRate: '83' }, 'other than 1'],
    [
      'an INR entry with a different INR value',
      { inrEquivalentPaise: 1 },
      'must equal amountMinor',
    ],
    ['a foreign entry without a rate', { currency: 'USD' }, 'need an FX rate'],
    [
      'a foreign entry with a bad INR value',
      { currency: 'USD', fxRate: '83', inrEquivalentPaise: 0 },
      'inrEquivalentPaise must be greater than zero',
    ],
    ['a long providerRef', { providerRef: 'x'.repeat(256) }, 'too long'],
    ['an unknown provider', { provider: 'PAYPAL' }, 'Unknown provider'],
    ['a long memo', { memo: 'm'.repeat(501) }, 'at most 500'],
  ])('rejects %s', async (_label, override, message) => {
    const { tx, ledgerTransaction } = makeTx();
    await expect(ledger.post(tx, { ...payment, ...(override as object) } as never)).rejects.toThrow(
      message,
    );
    expect(ledgerTransaction.create).not.toHaveBeenCalled();
  });

  it('rejects unsupported currencies', async () => {
    const { tx } = makeTx();
    await expect(ledger.post(tx, { ...payment, currency: 'JPY' as never })).rejects.toThrow(
      'Unsupported currency',
    );
  });

  it('throws a conflict when (type, providerRef) is already booked', async () => {
    const { tx, ledgerTransaction } = makeTx();
    ledgerTransaction.findUnique.mockResolvedValue({ id: 'existing' });
    const err = await ledger.post(tx, payment).catch((e) => e);
    expect(err).toBeInstanceOf(DuplicateLedgerEntryError);
    expect(err.getStatus()).toBe(409);
    expect(ledgerTransaction.findUnique).toHaveBeenCalledWith({
      where: { type_providerRef: { type: 'CLIENT_PAYMENT', providerRef: 'pay_123' } },
      select: { id: true },
    });
    expect(ledgerTransaction.create).not.toHaveBeenCalled();
  });

  it('maps a unique violation from a concurrent insert to the same conflict', async () => {
    const { tx, ledgerTransaction } = makeTx();
    ledgerTransaction.create.mockRejectedValue(uniqueViolation());
    await expect(ledger.post(tx, payment)).rejects.toBeInstanceOf(DuplicateLedgerEntryError);
  });

  it('rethrows other database errors unchanged', async () => {
    const { tx, ledgerTransaction } = makeTx();
    const boom = new Error('connection lost');
    ledgerTransaction.create.mockRejectedValue(boom);
    await expect(ledger.post(tx, payment)).rejects.toBe(boom);
    ledgerTransaction.create.mockRejectedValue(uniqueViolation());
    await expect(ledger.post(tx, { ...payment, providerRef: null })).rejects.toThrow('Unique');
  });

  it('refuses to run outside a transaction', async () => {
    const root = { $transaction: jest.fn(), ledgerTransaction: {} };
    await expect(ledger.post(root as never, payment)).rejects.toBeInstanceOf(NotInTransactionError);
    await expect(ledger.post(null as never, payment)).rejects.toBeInstanceOf(NotInTransactionError);
  });
});

describe('LedgerService.reverse', () => {
  const ledger = new LedgerService();
  const original = {
    id: 'orig',
    type: 'CLIENT_PAYMENT',
    direction: 'IN',
    projectId: 'p1',
    userId: 'u1',
    amountMinor: 1_999,
    currency: 'GBP',
    inrEquivalentPaise: 210_364,
    fxRate: new Prisma.Decimal('105.23456789'),
    provider: 'RAZORPAY',
    providerRef: 'pay_123',
    reversalOfId: null,
  };

  function txWith(found: unknown, existingReversal: unknown = null) {
    const made = makeTx();
    made.ledgerTransaction.findUnique
      .mockResolvedValueOnce(found)
      .mockResolvedValueOnce(existingReversal);
    return made;
  }

  it('adds an equal and opposite REVERSAL row linked to the original', async () => {
    const { tx, ledgerTransaction } = txWith(original);
    await ledger.reverse(tx, 'orig', '  wrong project  ', { id: 'adm', role: 'ADMIN' });
    expect(ledgerTransaction.create).toHaveBeenCalledWith({
      data: {
        type: 'REVERSAL',
        direction: 'OUT',
        projectId: 'p1',
        userId: 'u1',
        amountMinor: 1_999,
        currency: 'GBP',
        inrEquivalentPaise: 210_364,
        fxRate: original.fxRate,
        provider: 'RAZORPAY',
        providerRef: null,
        reversalOfId: 'orig',
        actorId: 'adm',
        actorRole: 'ADMIN',
        memo: 'wrong project',
      },
    });
  });

  it.each([
    ['OUT', 'IN'],
    ['NONE', 'NONE'],
  ])('flips %s to %s; system reversals have no actor', async (from, to) => {
    const { tx, ledgerTransaction } = txWith({ ...original, direction: from });
    await ledger.reverse(tx, 'orig', 'payout failed');
    expect(ledgerTransaction.create.mock.calls[0][0].data).toMatchObject({
      direction: to,
      actorId: null,
      actorRole: null,
    });
  });

  it('needs a reason', async () => {
    const { tx } = makeTx();
    await expect(ledger.reverse(tx, 'orig', '   ')).rejects.toBeInstanceOf(InvalidLedgerEntryError);
  });

  it('404s for an unknown entry', async () => {
    const { tx } = txWith(null);
    const err = await ledger.reverse(tx, 'nope', 'x').catch((e) => e);
    expect(err).toBeInstanceOf(LedgerEntryNotFoundError);
    expect(err.getStatus()).toBe(404);
  });

  it('cannot reverse a reversal', async () => {
    const { tx } = txWith({ ...original, type: 'REVERSAL' });
    await expect(ledger.reverse(tx, 'orig', 'x')).rejects.toThrow('cannot itself be reversed');
  });

  it('reverses each entry only once', async () => {
    const { tx, ledgerTransaction } = txWith(original, { id: 'rev-1' });
    await expect(ledger.reverse(tx, 'orig', 'x')).rejects.toBeInstanceOf(
      LedgerEntryAlreadyReversedError,
    );
    expect(ledgerTransaction.create).not.toHaveBeenCalled();
  });

  it('maps a concurrent duplicate reversal to the same conflict, rethrows other errors', async () => {
    const first = txWith(original);
    first.ledgerTransaction.create.mockRejectedValue(uniqueViolation());
    await expect(ledger.reverse(first.tx, 'orig', 'x')).rejects.toBeInstanceOf(
      LedgerEntryAlreadyReversedError,
    );

    const second = txWith(original);
    const boom = new Error('boom');
    second.ledgerTransaction.create.mockRejectedValue(boom);
    await expect(ledger.reverse(second.tx, 'orig', 'x')).rejects.toBe(boom);
  });

  it('refuses to run outside a transaction', async () => {
    await expect(
      ledger.reverse({ $transaction: jest.fn() } as never, 'orig', 'x'),
    ).rejects.toBeInstanceOf(NotInTransactionError);
  });
});
