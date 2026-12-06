import { BadRequestException, Logger } from '@nestjs/common';
import {
  isPaymentsConfigKey,
  PAYMENTS_CONFIG,
  PAYMENTS_CONFIG_KEYS,
  validateConfigValue,
} from './business-config.definitions';
import { BusinessConfigService } from './business-config.service';
import { MoneyAuditService } from './money-audit.service';

const row = (key: string, value: unknown, updatedById: string | null = 'adm-1') => ({
  key,
  value,
  updatedAt: new Date('2026-12-01T00:00:00Z'),
  updatedById,
});

function setup(rows: ReturnType<typeof row>[] = []) {
  const config = {
    findUnique: jest.fn(async ({ where }) => rows.find((r) => r.key === where.key) ?? null),
    findMany: jest.fn(async ({ where }) => rows.filter((r) => where.key.in.includes(r.key))),
    upsert: jest.fn().mockResolvedValue({}),
  };
  const tx = { config, $queryRaw: jest.fn().mockResolvedValue([]) };
  const prisma = {
    config,
    $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const audit = { record: jest.fn().mockResolvedValue({}) };
  const service = new BusinessConfigService(prisma as never, audit as unknown as MoneyAuditService);
  return { service, prisma, tx, config, audit };
}

beforeAll(() => jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined));
afterAll(() => jest.restoreAllMocks());

describe('business config definitions', () => {
  it('matches the spec §13.2 defaults', () => {
    expect(PAYMENTS_CONFIG['credits.capBps'].default).toBe(3000);
    expect(PAYMENTS_CONFIG['credits.capBps'].max).toBe(3000); // PRD fixes 30% as the maximum
    expect(PAYMENTS_CONFIG['reserve.holdDays'].default).toBe(90);
    expect(PAYMENTS_CONFIG['tds.roundToRupee'].default).toBe(true);
    expect(PAYMENTS_CONFIG_KEYS).toHaveLength(12);
  });

  it('has every default inside its own range', () => {
    for (const key of PAYMENTS_CONFIG_KEYS) {
      expect(validateConfigValue(key, PAYMENTS_CONFIG[key].default)).toBeNull();
    }
  });

  it('validates types and ranges', () => {
    expect(validateConfigValue('credits.capBps', 3001)).toBe(
      'credits.capBps must be between 0 and 3000',
    );
    expect(validateConfigValue('credits.capBps', -1)).toContain('between');
    expect(validateConfigValue('credits.capBps', 12.5)).toBe(
      'credits.capBps must be a whole number',
    );
    expect(validateConfigValue('credits.capBps', '2000')).toContain('whole number');
    expect(validateConfigValue('tds.roundToRupee', 'yes')).toBe(
      'tds.roundToRupee must be true or false',
    );
    expect(validateConfigValue('tds.roundToRupee', false)).toBeNull();
    expect(isPaymentsConfigKey('credits.capBps')).toBe(true);
    expect(isPaymentsConfigKey('toString')).toBe(false);
    expect(isPaymentsConfigKey(1)).toBe(false);
  });
});

describe('BusinessConfigService reads', () => {
  it('returns the stored value, or the default when no row exists', async () => {
    const { service } = setup([row('credits.capBps', 2500)]);
    await expect(service.get('credits.capBps')).resolves.toBe(2500);
    await expect(service.get('reserve.holdDays')).resolves.toBe(90);
  });

  it('falls back to the default (and logs) when a stored value is invalid', async () => {
    const { service } = setup([row('credits.capBps', 9000), row('tds.roundToRupee', 'nope')]);
    await expect(service.get('credits.capBps')).resolves.toBe(3000);
    await expect(service.get('tds.roundToRupee')).resolves.toBe(true);
    expect(Logger.prototype.error).toHaveBeenCalledWith(
      expect.stringContaining('Invalid stored value for credits.capBps'),
    );
  });

  it('reads through a transaction client when given one', async () => {
    const { service, config } = setup();
    const txConfig = { findUnique: jest.fn().mockResolvedValue(row('gst.rateBps', 1200)) };
    await expect(service.get('gst.rateBps', { config: txConfig } as never)).resolves.toBe(1200);
    expect(config.findUnique).not.toHaveBeenCalled();
  });

  it('rejects unknown keys', async () => {
    const { service } = setup();
    await expect(service.get('nope' as never)).rejects.toThrow('Unknown payments config key');
  });

  it('getAll returns every key', async () => {
    const { service } = setup([row('payout.slaHours', 12)]);
    const all = await service.getAll();
    expect(Object.keys(all)).toEqual(PAYMENTS_CONFIG_KEYS);
    expect(all['payout.slaHours']).toBe(12);
    expect(all['gst.rateBps']).toBe(1800);
  });

  it('list shows value, default, range and last change', async () => {
    const { service } = setup([row('credits.capBps', 2500), row('tds.roundToRupee', true, null)]);
    const list = await service.list();
    expect(list.find((e) => e.key === 'credits.capBps')).toEqual({
      key: 'credits.capBps',
      value: 2500,
      defaultValue: 3000,
      isDefault: false,
      type: 'int',
      min: 0,
      max: 3000,
      description: expect.any(String),
      updatedAt: '2026-12-01T00:00:00.000Z',
      updatedById: 'adm-1',
    });
    expect(list.find((e) => e.key === 'tds.roundToRupee')).toMatchObject({
      type: 'bool',
      min: null,
      max: null,
      isDefault: true,
      updatedById: null,
    });
    expect(list.find((e) => e.key === 'gst.rateBps')).toMatchObject({
      isDefault: true,
      updatedAt: null,
      updatedById: null,
    });
  });
});

describe('BusinessConfigService.update', () => {
  const admin = { id: 'adm-1', role: 'ADMIN' };

  it('locks, upserts and writes one audit row with before/after, in one transaction', async () => {
    const { service, prisma, tx, config, audit } = setup([row('credits.capBps', 3000)]);
    await service.update(
      admin,
      [
        { key: 'credits.capBps', value: 2500 },
        { key: 'tds.roundToRupee', value: false },
      ],
      '203.0.113.9',
    );

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(config.upsert).toHaveBeenCalledWith({
      where: { key: 'credits.capBps' },
      create: { key: 'credits.capBps', value: 2500, updatedById: 'adm-1' },
      update: { value: 2500, updatedById: 'adm-1' },
    });
    expect(config.upsert).toHaveBeenCalledTimes(2);
    expect(audit.record).toHaveBeenCalledWith(tx, {
      actor: admin,
      action: 'payments.config_update',
      targetType: 'config',
      targetId: null,
      before: { 'credits.capBps': 3000, 'tds.roundToRupee': true },
      after: { 'credits.capBps': 2500, 'tds.roundToRupee': false },
      ip: '203.0.113.9',
    });
  });

  it('rejects the whole request if any change is invalid, and writes nothing', async () => {
    const { service, prisma } = setup();
    const err = await service
      .update(
        admin,
        [
          { key: 'credits.capBps', value: 2000 },
          { key: 'credits.capBps', value: 2100 },
          { key: 'reserve.holdDays', value: 365 },
          { key: 'made.up', value: 1 },
        ],
        null,
      )
      .catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(err.getResponse().message).toEqual([
      'credits.capBps is listed more than once',
      'reserve.holdDays must be between 30 and 180',
      'Unknown setting: made.up',
    ]);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects an empty change list', async () => {
    const { service } = setup();
    await expect(service.update(admin, [], null)).rejects.toBeInstanceOf(BadRequestException);
  });
});
