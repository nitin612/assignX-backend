import { Prisma } from '@prisma/client';

/**
 * A Prisma client that is *inside* an interactive transaction (`prisma.$transaction(async (tx) => …)`).
 *
 * Every money write (ledger row, audit row, outbox event) must happen in the same DB transaction
 * as the state change it records (spec Definition of Done). This type enforces it twice:
 *
 * - Compile time: the root `PrismaService` has a `$transaction` method, so it is NOT assignable to
 *   `Tx` (`$transaction?: never`). Passing `this.prisma` instead of `tx` is a type error.
 * - Run time: `assertInTransaction` rejects any client that still has `$transaction`, which
 *   catches `as any` casts and plain-JS callers.
 */
export type Tx = Prisma.TransactionClient & { $transaction?: never };

export class NotInTransactionError extends Error {
  constructor() {
    super('Money writes must run inside prisma.$transaction(async (tx) => ...)');
    this.name = 'NotInTransactionError';
  }
}

export function assertInTransaction(client: unknown): asserts client is Tx {
  if (
    client === null ||
    typeof client !== 'object' ||
    typeof (client as { $transaction?: unknown }).$transaction === 'function'
  ) {
    throw new NotInTransactionError();
  }
}

/** Who performed a money action. `null` means the system (webhook handler, scheduled job). */
export interface Actor {
  id: string;
  role: string;
}
