import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma/prisma.service';
import {
  isPaymentsConfigKey,
  PAYMENTS_CONFIG,
  PAYMENTS_CONFIG_KEYS,
  PaymentsConfigKey,
  PaymentsConfigValue,
  PaymentsConfigValues,
  validateConfigValue,
} from './business-config.definitions';
import { MoneyAuditService } from './money-audit.service';
import { Actor, Tx } from './tx';

export interface ConfigChange {
  key: string;
  value: unknown;
}

export interface ConfigEntryView {
  key: PaymentsConfigKey;
  value: number | boolean;
  defaultValue: number | boolean;
  isDefault: boolean;
  type: 'int' | 'bool';
  min: number | null;
  max: number | null;
  description: string;
  updatedAt: string | null;
  updatedById: string | null;
}

type ConfigRow = {
  key: string;
  value: Prisma.JsonValue;
  updatedAt: Date;
  updatedById: string | null;
};

/**
 * Typed reads and audited writes of the payment rules in the `config` table (spec §13.2).
 *
 * Reads never fail: a missing row, or a row that no longer passes validation (e.g. edited by
 * hand in the DB), falls back to the default and logs an error. Writes are validated against
 * the allowed ranges and recorded in `audit_logs` in the same transaction.
 */
@Injectable()
export class BusinessConfigService {
  private readonly logger = new Logger(BusinessConfigService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: MoneyAuditService,
  ) {}

  /** Pass `tx` to read inside a money transaction, so the value matches what that tx sees. */
  async get<K extends PaymentsConfigKey>(key: K, tx?: Tx): Promise<PaymentsConfigValue<K>> {
    if (!isPaymentsConfigKey(key)) {
      throw new Error(`Unknown payments config key: ${String(key)}`);
    }
    const row = await (tx ?? this.prisma).config.findUnique({ where: { key } });
    return this.resolve(key, row) as PaymentsConfigValue<K>;
  }

  /** All payment rules at once, e.g. when one calculation needs several values. */
  async getAll(tx?: Tx): Promise<PaymentsConfigValues> {
    const rows = await this.loadRows(tx);
    const values = {} as Record<PaymentsConfigKey, number | boolean>;
    for (const key of PAYMENTS_CONFIG_KEYS) values[key] = this.resolve(key, rows.get(key));
    return values as PaymentsConfigValues;
  }

  /** Admin view: each rule with its value, default, range and last change. */
  async list(): Promise<ConfigEntryView[]> {
    const rows = await this.loadRows();
    return PAYMENTS_CONFIG_KEYS.map((key) => this.view(key, rows.get(key)));
  }

  /**
   * Validates every change first (all-or-nothing), then upserts them and writes one audit row
   * with the before/after values, in a single transaction.
   */
  async update(
    actor: Actor,
    changes: ConfigChange[],
    ip: string | null,
  ): Promise<ConfigEntryView[]> {
    const errors: string[] = [];
    const seen = new Set<string>();
    for (const { key, value } of changes) {
      if (!isPaymentsConfigKey(key)) {
        errors.push(`Unknown setting: ${String(key).slice(0, 64)}`);
        continue;
      }
      if (seen.has(key)) errors.push(`${key} is listed more than once`);
      seen.add(key);
      const error = validateConfigValue(key, value);
      if (error) errors.push(error);
    }
    if (changes.length === 0) errors.push('No changes given');
    if (errors.length) throw new BadRequestException(errors);

    await this.prisma.$transaction(async (tx) => {
      const keys = changes.map((c) => c.key as PaymentsConfigKey);
      // Lock existing rows so two admins saving at once produce a consistent before/after.
      await tx.$queryRaw`SELECT key FROM config WHERE key IN (${Prisma.join(keys)}) FOR UPDATE`;
      const rows = await this.loadRows(tx as Tx, keys);

      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      for (const { key, value } of changes as {
        key: PaymentsConfigKey;
        value: number | boolean;
      }[]) {
        before[key] = this.resolve(key, rows.get(key));
        after[key] = value;
        await tx.config.upsert({
          where: { key },
          create: { key, value, updatedById: actor.id },
          update: { value, updatedById: actor.id },
        });
      }

      await this.audit.record(tx as Tx, {
        actor,
        action: 'payments.config_update',
        targetType: 'config',
        targetId: null,
        before,
        after,
        ip,
      });
    });

    return this.list();
  }

  private async loadRows(tx?: Tx, keys: PaymentsConfigKey[] = PAYMENTS_CONFIG_KEYS) {
    const rows: ConfigRow[] = await (tx ?? this.prisma).config.findMany({
      where: { key: { in: keys } },
    });
    return new Map(rows.map((r) => [r.key, r]));
  }

  private resolve(key: PaymentsConfigKey, row: ConfigRow | null | undefined): number | boolean {
    const fallback = PAYMENTS_CONFIG[key].default;
    if (!row) return fallback;
    const error = validateConfigValue(key, row.value);
    if (error) {
      this.logger.error(`Invalid stored value for ${key} (${error}); using default ${fallback}`);
      return fallback;
    }
    return row.value as number | boolean;
  }

  private view(key: PaymentsConfigKey, row: ConfigRow | undefined): ConfigEntryView {
    const def = PAYMENTS_CONFIG[key];
    const value = this.resolve(key, row);
    return {
      key,
      value,
      defaultValue: def.default,
      isDefault: value === def.default,
      type: def.type,
      min: def.type === 'int' ? def.min : null,
      max: def.type === 'int' ? def.max : null,
      description: def.description,
      updatedAt: row ? row.updatedAt.toISOString() : null,
      updatedById: row?.updatedById ?? null,
    };
  }
}
