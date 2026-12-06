import { Injectable } from '@nestjs/common';
import { OutboxEvent, Prisma } from '@prisma/client';
import { toSafeJson } from './sensitive-keys';
import { assertInTransaction, Tx } from './tx';

/**
 * Domain events Payments emits (spec §5.4, plus `payout.queued` from §10.11). Other modules
 * (Notifications, Chat, Projects) react to these. Add a name here before emitting it.
 */
export const OUTBOX_EVENT_TYPES = [
  'payment.confirmed',
  'payment.failed',
  'payment.unapplied_refund_started',
  'invoice.issued',
  'refund.initiated',
  'refund.completed',
  'refund.failed',
  'credit_note.issued',
  'credits.earned',
  'payout.queued',
  'payout.sent',
  'payout.failed',
  'referral_bonus.earned',
  'dispute.opened',
  'ops.alert',
] as const;

export type OutboxEventType = (typeof OUTBOX_EVENT_TYPES)[number];

/** Keeps payloads small: they carry ids and facts, the consumer loads anything else it needs. */
const MAX_PAYLOAD_BYTES = 8 * 1024;

export class InvalidOutboxEventError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidOutboxEventError';
  }
}

/**
 * Transactional outbox (spec §5.4; Q14 default: DB-backed, no Redis).
 *
 * Instead of calling Notifications/Chat directly (which could fail after we commit, or succeed
 * before we roll back), we insert an `outbox_events` row in the SAME transaction as the money
 * change. A dispatcher (PAY-27) later reads PENDING rows and delivers them, retrying on failure.
 * So an event is sent if and only if the change it describes was committed.
 *
 * Payloads are ids and non-sensitive facts only. Keys that look like PII or secrets are
 * rejected, not redacted: putting them there is a bug that should fail loudly in tests.
 */
@Injectable()
export class OutboxService {
  async enqueue(
    tx: Tx,
    type: OutboxEventType,
    aggregateId: string,
    payload: Record<string, unknown>,
    opts: { availableAt?: Date } = {},
  ): Promise<OutboxEvent> {
    assertInTransaction(tx);
    if (!(OUTBOX_EVENT_TYPES as readonly string[]).includes(type)) {
      throw new InvalidOutboxEventError(`Unknown outbox event type: ${String(type)}`);
    }
    if (typeof aggregateId !== 'string' || !aggregateId.trim()) {
      throw new InvalidOutboxEventError('aggregateId is required');
    }
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new InvalidOutboxEventError('Outbox payload must be an object');
    }

    let safe: Prisma.InputJsonObject;
    try {
      safe = toSafeJson(payload, 'reject') as Prisma.InputJsonObject;
    } catch (err) {
      throw new InvalidOutboxEventError((err as Error).message);
    }
    if (Buffer.byteLength(JSON.stringify(safe), 'utf8') > MAX_PAYLOAD_BYTES) {
      throw new InvalidOutboxEventError('Outbox payload is too large');
    }

    return tx.outboxEvent.create({
      data: {
        eventType: type,
        aggregateId: aggregateId.trim(),
        payload: safe,
        ...(opts.availableAt ? { availableAt: opts.availableAt } : {}),
      },
    });
  }
}
