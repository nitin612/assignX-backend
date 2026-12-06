import { Injectable } from '@nestjs/common';
import { AuditLog, Prisma } from '@prisma/client';
import { toSafeJson } from './sensitive-keys';
import { Actor, assertInTransaction, Tx } from './tx';

export interface MoneyAuditRecord {
  /** null = system (webhook handler, scheduled job). */
  actor: Actor | null;
  /** Dotted lowercase verb, e.g. `payments.config.update`, `refund.execute`, `payout.withhold`. */
  action: string;
  /** What was acted on, e.g. `config`, `refund`, `payout`, `project`. */
  targetType: string;
  targetId?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
}

const ACTION_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/;
const TARGET_PATTERN = /^[a-z][a-z0-9_]*$/;

export class InvalidAuditRecordError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidAuditRecordError';
  }
}

/**
 * Writes `audit_logs` rows for money actions (spec Definition of Done, PRD AC-32): who did what,
 * to which record, what it looked like before and after, and from which IP.
 *
 * Always called with the same transaction as the change itself, so an action is never recorded
 * without happening, or done without being recorded. Audit rows are append-only (DB trigger).
 * Sensitive fields in `before`/`after` (bank details, secrets, emails, phones…) are replaced
 * with "[REDACTED]".
 */
@Injectable()
export class MoneyAuditService {
  async record(tx: Tx, entry: MoneyAuditRecord): Promise<AuditLog> {
    assertInTransaction(tx);
    if (typeof entry.action !== 'string' || !ACTION_PATTERN.test(entry.action)) {
      throw new InvalidAuditRecordError('Audit action must look like "area.verb"');
    }
    if (typeof entry.targetType !== 'string' || !TARGET_PATTERN.test(entry.targetType)) {
      throw new InvalidAuditRecordError('Audit targetType must be a lowercase identifier');
    }

    return tx.auditLog.create({
      data: {
        actorId: entry.actor?.id ?? null,
        role: entry.actor?.role ?? 'SYSTEM',
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId ?? null,
        beforeJson: toJsonColumn(entry.before),
        afterJson: toJsonColumn(entry.after),
        ip: entry.ip ? entry.ip.slice(0, 64) : null,
      },
    });
  }
}

function toJsonColumn(value: unknown): Prisma.InputJsonValue | typeof Prisma.DbNull {
  if (value === undefined || value === null) return Prisma.DbNull;
  return toSafeJson(value, 'redact') as Prisma.InputJsonValue;
}
