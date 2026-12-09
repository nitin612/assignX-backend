/**
 * PAY-06 integration test against a REAL Postgres: parallel holds never overdraw (T-CON-03),
 * release is idempotent, and the cached balance always equals the sum of the credit ledger.
 *
 * Runs only when TEST_DATABASE_URL points at a disposable database with `prisma migrate deploy`
 * applied (credits_ledger is append-only, so rows can never be cleaned up). Skipped otherwise.
 */
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../src/database/prisma/prisma.service';
import {
  CreditHoldAlreadyExistsError,
  CreditsService,
  InsufficientCreditsError,
} from '../src/modules/payments/credits/credits.service';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

d('client credits: holds and releases (PAY-06)', () => {
  let db: PrismaClient;
  let service: CreditsService;
  const u = () => `t${Date.now()}${Math.floor(Math.random() * 1e6)}`;

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    service = new CreditsService(db as unknown as PrismaService, new ConfigService());
  });
  afterAll(async () => db.$disconnect());

  /** A client holding `balance` paise, backed by one matching ledger row. */
  async function newClient(balance: number): Promise<string> {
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
    return user.id;
  }

  const balanceOf = async (clientId: string) =>
    (await db.clientProfile.findUniqueOrThrow({ where: { userId: clientId } })).creditBalanceInr;

  const ledgerSum = async (clientId: string) =>
    (await db.creditLedgerEntry.aggregate({ where: { clientId }, _sum: { amountPaise: true } }))
      ._sum.amountPaise ?? 0;

  it('hold reduces the balance and release gives it back; balance == sum(ledger) throughout', async () => {
    const client = await newClient(1_000);
    const order = randomUUID();

    const held = await db.$transaction((tx) => service.hold(tx, client, 400, order));
    expect(held.balanceAfterPaise).toBe(600);
    expect(await balanceOf(client)).toBe(600);
    expect(await ledgerSum(client)).toBe(600);

    const released = await db.$transaction((tx) => service.release(tx, order));
    expect(released).toMatchObject({ released: true, amountPaise: 400, balanceAfterPaise: 1_000 });
    expect(await balanceOf(client)).toBe(1_000);
    expect(await ledgerSum(client)).toBe(1_000);
  });

  it('T-CON-03: parallel holds never overdraw the balance', async () => {
    const client = await newClient(1_000);
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () =>
        db.$transaction((tx) => service.hold(tx, client, 400, randomUUID())),
      ),
    );

    const ok = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(ok).toHaveLength(2); // 2 × 400 = 800 ≤ 1000 < 3 × 400
    expect(failed).toHaveLength(4);
    for (const f of failed) expect(f.reason).toBeInstanceOf(InsufficientCreditsError);

    expect(await balanceOf(client)).toBe(200);
    expect(await ledgerSum(client)).toBe(200);
  });

  it("a failed hold leaves nothing behind (rolled back with the caller's transaction)", async () => {
    const client = await newClient(500);
    const order = randomUUID();
    await expect(
      db.$transaction(async (tx) => {
        await service.hold(tx, client, 300, order);
        throw new Error('order creation failed');
      }),
    ).rejects.toThrow('order creation failed');

    expect(await balanceOf(client)).toBe(500);
    expect(await ledgerSum(client)).toBe(500);
    expect(await db.creditLedgerEntry.count({ where: { paymentOrderId: order } })).toBe(0);
  });

  it('refuses to hold more than the balance', async () => {
    const client = await newClient(100);
    await expect(
      db.$transaction((tx) => service.hold(tx, client, 101, randomUUID())),
    ).rejects.toMatchObject({ requestedPaise: 101, availablePaise: 100 });
    expect(await balanceOf(client)).toBe(100);
  });

  it('refuses a second hold for the same order', async () => {
    const client = await newClient(1_000);
    const order = randomUUID();
    await db.$transaction((tx) => service.hold(tx, client, 100, order));
    await expect(
      db.$transaction((tx) => service.hold(tx, client, 100, order)),
    ).rejects.toBeInstanceOf(CreditHoldAlreadyExistsError);
    expect(await balanceOf(client)).toBe(900);
  });

  it('release is idempotent, also under concurrency: credits come back exactly once', async () => {
    const client = await newClient(1_000);
    const order = randomUUID();
    await db.$transaction((tx) => service.hold(tx, client, 700, order));

    const results = await Promise.all(
      Array.from({ length: 4 }, () => db.$transaction((tx) => service.release(tx, order))),
    );
    expect(results.filter((r) => r.released)).toHaveLength(1);
    expect(await balanceOf(client)).toBe(1_000);
    expect(await ledgerSum(client)).toBe(1_000);
    expect(
      await db.creditLedgerEntry.count({ where: { paymentOrderId: order, type: 'HOLD_RELEASE' } }),
    ).toBe(1);
  });

  it('release of an order that never held credits is a no-op', async () => {
    const result = await db.$transaction((tx) => service.release(tx, randomUUID()));
    expect(result.released).toBe(false);
  });

  it('GET /credits read model returns balance, code and newest-first history', async () => {
    const client = await newClient(1_000);
    await db.$transaction((tx) => service.hold(tx, client, 250, randomUUID()));

    const overview = await service.getOverview(client, 1, 10);
    expect(overview.balancePaise).toBe(750);
    expect(overview.ledger.total).toBe(2);
    expect(overview.ledger.items.map((i) => i.kind)).toEqual(['REDEEMED', 'EARNED']);
  });
});
