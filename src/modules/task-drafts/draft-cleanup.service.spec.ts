import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma/prisma.service';
import { CLEANUP_BATCH_SIZE, DraftCleanupService } from './draft-cleanup.service';
import { DraftStorageService } from './draft-storage.service';

const NOW = new Date('2027-01-08T21:30:00.000Z'); // 03:00 India time on 9 Jan 2027
const CUTOFF = new Date('2027-01-01T21:30:00.000Z'); // exactly 7 days before

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

type Where = Prisma.TaskDraftWhereInput;

/**
 * A fake database: three lists of draft ids, one per group, returned page by page the way the
 * service asks for them. Each test sets which ids are in which group and what the lock finds.
 */
function setup(groups: { unfinished?: number; submitted?: number; deleted?: number } = {}) {
  const lists = {
    unfinished: Array.from({ length: groups.unfinished ?? 0 }, (_, i) => uuid(1000 + i)),
    submitted: Array.from({ length: groups.submitted ?? 0 }, (_, i) => uuid(2000 + i)),
    deleted: Array.from({ length: groups.deleted ?? 0 }, (_, i) => uuid(3000 + i)),
  };
  const groupOf = (where: Where): keyof typeof lists => {
    const base = (where.AND ? (where.AND as Where[])[0] : where) as Where;
    if (base.client) return 'deleted';
    if (base.submittedAt === null) return 'unfinished';
    return 'submitted';
  };
  const findMany = jest.fn(
    async (args: { where: Where; take: number }): Promise<{ id: string }[]> => {
      const list = lists[groupOf(args.where)];
      const after = args.where.AND
        ? ((args.where.AND as Where[])[1].id as { gt: string }).gt
        : undefined;
      return list
        .filter((id) => after === undefined || id > after)
        .slice(0, args.take)
        .map((id) => ({ id }));
    },
  );
  const lockFinds = jest.fn((_id: string) => true);
  const txDelete = jest.fn(async (_args: unknown) => ({}));
  const tx = {
    $queryRaw: jest.fn(async (_s: TemplateStringsArray, id: string) =>
      lockFinds(id) ? [{ id }] : [],
    ),
    taskDraft: { delete: txDelete },
  };
  const deleteMany = jest.fn(async (_args: unknown) => ({ count: 1 }));
  const prisma = {
    taskDraft: { findMany, deleteMany },
    $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const storage = { deleteDraftFolder: jest.fn(async (_id: string) => undefined) };
  const service = new DraftCleanupService(
    prisma as unknown as PrismaService,
    storage as unknown as DraftStorageService,
  );
  const lines: string[] = [];
  const logger = (service as unknown as { logger: { log: jest.Mock; warn: jest.Mock } }).logger;
  jest.spyOn(logger, 'log').mockImplementation((m: string) => void lines.push(m));
  jest.spyOn(logger, 'warn').mockImplementation((m: string) => void lines.push(m));
  return { service, prisma, tx, storage, findMany, deleteMany, txDelete, lockFinds, lines };
}

describe('daily draft clean-up (AD-8, spec 8.2, 8.4, 8.5, 8.8)', () => {
  it('AC1 (8.2): runs every day at 03:00 India time', () => {
    const options = Reflect.getMetadata(
      'SCHEDULE_CRON_OPTIONS',
      DraftCleanupService.prototype.scheduledRun,
    ) as { cronTime: string; timeZone: string };
    expect(options.cronTime).toBe('0 3 * * *');
    expect(options.timeZone).toBe('Asia/Kolkata');
  });

  it('AC1 (8.2) and AC2 (8.4): the cut-off is exactly 7 days before the run', async () => {
    const { service, findMany } = setup();
    await service.runOnce(NOW);
    const wheres = findMany.mock.calls.map(([a]) => a.where);
    expect(wheres).toEqual([
      { submittedAt: null, lastChangedAt: { lt: CUTOFF } },
      { submittedAt: { lt: CUTOFF } },
      { submittedAt: null, client: { deletedAt: { not: null } } },
    ]);
  });

  it('AC1 (8.2): an old unfinished draft loses its files and its row, under a row lock', async () => {
    const { service, tx, storage, txDelete } = setup({ unfinished: 1 });
    const result = await service.runOnce(NOW);
    expect(result.unfinished).toEqual({ deleted: 1, failed: 0 });
    const sql = (tx.$queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?');
    expect(sql).toMatch(/submitted_at IS NULL/);
    expect(sql).toMatch(/FOR UPDATE OF d SKIP LOCKED/);
    expect(tx.$queryRaw.mock.calls[0]).toContainEqual(CUTOFF); // re-checked with the same cut-off
    expect(storage.deleteDraftFolder).toHaveBeenCalledWith(uuid(1000));
    expect(txDelete).toHaveBeenCalledWith({ where: { id: uuid(1000) } });
    // files first, then the row, in the same transaction
    expect(storage.deleteDraftFolder.mock.invocationCallOrder[0]).toBeLessThan(
      txDelete.mock.invocationCallOrder[0],
    );
  });

  it('AC1: a draft that changed or was submitted since it was listed is left alone', async () => {
    const { service, storage, txDelete, lockFinds } = setup({ unfinished: 1 });
    lockFinds.mockReturnValue(false);
    const result = await service.runOnce(NOW);
    expect(result.unfinished).toEqual({ deleted: 0, failed: 0 });
    expect(storage.deleteDraftFolder).not.toHaveBeenCalled();
    expect(txDelete).not.toHaveBeenCalled();
  });

  it('AC2 (8.4): a submitted draft loses only its row; no file is touched', async () => {
    const { service, storage, deleteMany } = setup({ submitted: 2 });
    const result = await service.runOnce(NOW);
    expect(result.submitted).toEqual({ deleted: 2, failed: 0 });
    expect(deleteMany).toHaveBeenCalledWith({
      where: { id: uuid(2000), submittedAt: { lt: CUTOFF } },
    });
    expect(storage.deleteDraftFolder).not.toHaveBeenCalled();
  });

  it('AC3 (8.5): an unfinished draft of a deleted account loses its files and row', async () => {
    const { service, tx, storage } = setup({ deleted: 1 });
    const result = await service.runOnce(NOW);
    expect(result.deleted_account).toEqual({ deleted: 1, failed: 0 });
    const sql = (tx.$queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?');
    expect(sql).toMatch(/u\.deleted_at IS NOT NULL/);
    expect(storage.deleteDraftFolder).toHaveBeenCalledWith(uuid(3000));
  });

  it('AC4 (8.8): one failing draft is counted and logged, and the others still go', async () => {
    const { service, storage, lines } = setup({ unfinished: 3, submitted: 1 });
    storage.deleteDraftFolder.mockImplementation(async (id: string) => {
      if (id === uuid(1001)) throw new Error('disk error /secret/path/brief.pdf');
    });
    const result = await service.runOnce(NOW);
    expect(result.unfinished).toEqual({ deleted: 2, failed: 1 });
    expect(result.submitted).toEqual({ deleted: 1, failed: 0 });
    const failure = lines.map((l) => JSON.parse(l)).find((l) => l.ok === false);
    expect(failure).toMatchObject({ draftId: uuid(1001), action: 'cleanup.delete', ok: false });
    expect(lines.join('\n')).not.toMatch(/brief|secret|disk error/); // spec 8.6
  });

  it('AC4: a failure in the transaction leaves the row (no delete) for the next run', async () => {
    const { service, storage, txDelete } = setup({ unfinished: 1 });
    storage.deleteDraftFolder.mockRejectedValue(new Error('storage down'));
    await service.runOnce(NOW);
    expect(txDelete).not.toHaveBeenCalled();
  });

  it('logs one line per group with counts only (8.6, 8.7)', async () => {
    const { service, lines } = setup({ unfinished: 1, submitted: 1, deleted: 1 });
    await service.runOnce(NOW);
    const summaries = lines
      .map((l) => JSON.parse(l))
      .filter((l) => l.event === 'task_draft_cleanup');
    expect(summaries.map((s) => [s.group, s.deleted, s.failed])).toEqual([
      ['unfinished', 1, 0],
      ['submitted', 1, 0],
      ['deleted_account', 1, 0],
    ]);
    for (const s of summaries) {
      expect(Object.keys(s).sort()).toEqual(['at', 'deleted', 'event', 'failed', 'group']);
    }
  });

  it(`works through a backlog in batches of ${CLEANUP_BATCH_SIZE}, each draft once`, async () => {
    const { service, findMany, storage } = setup({ unfinished: 250 });
    const result = await service.runOnce(NOW);
    expect(result.unfinished).toEqual({ deleted: 250, failed: 0 });
    const unfinishedCalls = findMany.mock.calls.filter(([a]) => {
      const base = (a.where.AND ? (a.where.AND as Where[])[0] : a.where) as Where;
      return base.submittedAt === null && !base.client;
    });
    expect(unfinishedCalls).toHaveLength(3); // 100 + 100 + 50
    expect(unfinishedCalls.every(([a]) => a.take === CLEANUP_BATCH_SIZE)).toBe(true);
    expect(new Set(storage.deleteDraftFolder.mock.calls.map(([id]) => id)).size).toBe(250);
  });

  it('the daily run never overlaps itself, and a database outage does not crash the app', async () => {
    const { service, findMany, lines } = setup();
    let release!: () => void;
    findMany.mockImplementationOnce(
      () => new Promise<{ id: string }[]>((r) => (release = () => r([]))),
    );
    const first = service.scheduledRun();
    await service.scheduledRun(); // returns at once while the first is still running
    expect(findMany).toHaveBeenCalledTimes(1);
    release();
    await first;

    findMany.mockRejectedValueOnce(new Error('connection refused'));
    await expect(service.scheduledRun()).resolves.toBeUndefined();
    expect(lines.map((l) => JSON.parse(l)).pop()).toMatchObject({
      action: 'cleanup.run',
      ok: false,
    });
  });
});
