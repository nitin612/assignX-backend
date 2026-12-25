import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma/prisma.service';
import { ProjectStorageService } from './project-storage.service';
import { CLEANUP_BATCH_SIZE, UploadCleanupService } from './upload-cleanup.service';

const NOW = new Date('2027-01-08T22:00:00.000Z'); // 03:30 India time on 9 Jan 2027
const CUTOFF = new Date('2027-01-01T22:00:00.000Z'); // exactly 7 days before
const CLIENT = '11111111-1111-4111-8111-111111111111';

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const keyOf = (id: string) => `task-files/${CLIENT}/${id}.pdf`;

type Where = Prisma.TaskUploadWhereInput;

/** A fake database: ids of unused and of attached uploads, returned page by page. */
function setup(groups: { unused?: number; attached?: number } = {}) {
  const lists = {
    unused: Array.from({ length: groups.unused ?? 0 }, (_, i) => uuid(1000 + i)),
    attached: Array.from({ length: groups.attached ?? 0 }, (_, i) => uuid(2000 + i)),
  };
  const findMany = jest.fn(async (args: { where: Where; take: number }) => {
    const [base, page] = (args.where.AND ?? [args.where]) as Where[];
    const after = (page?.id as { gt: string } | undefined)?.gt ?? '';
    return (base.attachedAt === null ? lists.unused : lists.attached)
      .filter((id) => id > after)
      .slice(0, args.take)
      .map((id) => ({ id }));
  });
  const lockFinds = jest.fn((id: string): { client_id: string; storage_key: string }[] => [
    { client_id: CLIENT, storage_key: keyOf(id) },
  ]);
  const tx = {
    $queryRaw: jest.fn(async (_sql: TemplateStringsArray, id: string, _cutoff: Date) =>
      lockFinds(id),
    ),
    projectAttachment: { count: jest.fn(async (_args: unknown) => 0) },
    taskUpload: { delete: jest.fn(async (_args: unknown) => ({})) },
  };
  const deleteMany = jest.fn(async (_args: unknown) => ({ count: 1 }));
  const prisma = {
    taskUpload: { findMany, deleteMany },
    $transaction: jest.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
  };
  const storage = { delete: jest.fn(async (_key: string) => undefined) };
  const service = new UploadCleanupService(
    prisma as unknown as PrismaService,
    storage as unknown as ProjectStorageService,
  );
  const lines: string[] = [];
  const logger = (service as unknown as { logger: { log: jest.Mock; warn: jest.Mock } }).logger;
  jest.spyOn(logger, 'log').mockImplementation((m: string) => void lines.push(m));
  jest.spyOn(logger, 'warn').mockImplementation((m: string) => void lines.push(m));
  return { service, tx, storage, findMany, deleteMany, lockFinds, lines };
}

describe('daily clean-up of unused uploads (AD-18, work spec 4.8, 9.4 to 9.6)', () => {
  it('AC4 (9.5): runs every day at 03:30 India time', () => {
    const options = Reflect.getMetadata(
      'SCHEDULE_CRON_OPTIONS',
      UploadCleanupService.prototype.scheduledRun,
    ) as { cronTime: string; timeZone: string };
    expect(options.cronTime).toBe('30 3 * * *');
    expect(options.timeZone).toBe('Asia/Kolkata');
  });

  it('AC1 (4.8): the cut-off is exactly 7 days before the run', async () => {
    const { service, findMany } = setup();
    await service.runOnce(NOW);
    expect(findMany.mock.calls.map(([a]) => a.where)).toEqual([
      { attachedAt: null, createdAt: { lt: CUTOFF } },
      { attachedAt: { lt: CUTOFF } },
    ]);
  });

  it('AC1: an unused upload is locked and checked again, then its file and its row go', async () => {
    const { service, tx, storage } = setup({ unused: 1 });
    expect(await service.runOnce(NOW)).toEqual({ deleted: 1, failed: 0 });
    const [sql, id, cutoff] = tx.$queryRaw.mock.calls[0];
    expect(sql.join('?')).toMatch(/attached_at IS NULL/);
    expect(sql.join('?')).toMatch(/FOR UPDATE SKIP LOCKED/);
    expect([id, cutoff]).toEqual([uuid(1000), CUTOFF]);
    expect(storage.delete).toHaveBeenCalledWith(keyOf(uuid(1000)));
    expect(tx.taskUpload.delete).toHaveBeenCalledWith({ where: { id: uuid(1000) } });
    expect(storage.delete.mock.invocationCallOrder[0]).toBeLessThan(
      tx.taskUpload.delete.mock.invocationCallOrder[0],
    );
  });

  it('AC3, AC6: an upload that is busy, attached or gone since it was listed is left alone', async () => {
    const { service, tx, storage, lockFinds } = setup({ unused: 1 });
    lockFinds.mockReturnValue([]);
    expect(await service.runOnce(NOW)).toEqual({ deleted: 0, failed: 0 });
    expect(storage.delete).not.toHaveBeenCalled();
    expect(tx.taskUpload.delete).not.toHaveBeenCalled();
  });

  it('AC2: an attached upload loses only its row; no file is touched', async () => {
    const { service, storage, deleteMany } = setup({ attached: 2 });
    expect(await service.runOnce(NOW)).toEqual({ deleted: 2, failed: 0 });
    expect(deleteMany).toHaveBeenCalledWith({
      where: { id: uuid(2000), attachedAt: { lt: CUTOFF } },
    });
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it.each([
    ['a draft file', `task-drafts/${CLIENT}/a.pdf`],
    ['a file of another client', 'task-files/22222222-2222-4222-8222-222222222222/a.pdf'],
    ['a chat file', `chat/${CLIENT}/a.pdf`],
  ])('AC2: never deletes %s, even when a row points at it', async (_name, storage_key) => {
    const { service, tx, storage, lockFinds } = setup({ unused: 1 });
    lockFinds.mockReturnValue([{ client_id: CLIENT, storage_key }]);
    expect(await service.runOnce(NOW)).toEqual({ deleted: 0, failed: 1 });
    expect(storage.delete).not.toHaveBeenCalled();
    expect(tx.taskUpload.delete).not.toHaveBeenCalled();
  });

  it('AC2: never deletes a file that a task uses, even when the upload is not marked', async () => {
    const { service, tx, storage } = setup({ unused: 1 });
    tx.projectAttachment.count.mockResolvedValue(1);
    expect(await service.runOnce(NOW)).toEqual({ deleted: 0, failed: 1 });
    expect(storage.delete).not.toHaveBeenCalled();
    expect(tx.taskUpload.delete).not.toHaveBeenCalled();
  });

  it('AC5 (9.6): one failing file keeps its row, and the others still go', async () => {
    const { service, tx, storage, deleteMany, lines } = setup({ unused: 3, attached: 2 });
    storage.delete.mockImplementation(async (key: string) => {
      if (key === keyOf(uuid(1001))) throw new Error(`EACCES ${key}`);
    });
    deleteMany.mockRejectedValueOnce(new Error('connection lost'));
    expect(await service.runOnce(NOW)).toEqual({ deleted: 3, failed: 2 });
    expect(tx.taskUpload.delete.mock.calls).toEqual([
      [{ where: { id: uuid(1000) } }],
      [{ where: { id: uuid(1002) } }],
    ]);
    // Counts and results only (9.4): no ids, no keys, no error text.
    expect(lines.join('\n')).not.toMatch(/task-files|EACCES|connection|0000-4000|\.pdf/);
    expect(lines.map((l) => JSON.parse(l)).filter((l) => l.ok === false)).toHaveLength(2);
  });

  it('logs one line per group with counts only', async () => {
    const { service, lines } = setup({ unused: 1, attached: 2 });
    await service.runOnce(NOW);
    const at = expect.any(String);
    expect(lines.map((l) => JSON.parse(l))).toEqual([
      { event: 'task_upload_cleanup', group: 'unused', deleted: 1, failed: 0, at },
      { event: 'task_upload_cleanup', group: 'attached', deleted: 2, failed: 0, at },
    ]);
  });

  it(`AC5: works in batches of ${CLEANUP_BATCH_SIZE} and ends even when every file fails`, async () => {
    const { service, findMany, storage } = setup({ unused: 200, attached: 150 });
    storage.delete.mockRejectedValue(new Error('disk down'));
    expect(await service.runOnce(NOW)).toEqual({ deleted: 150, failed: 200 });
    expect(findMany).toHaveBeenCalledTimes(3 + 2); // 100 + 100 + 0, then 100 + 50
    expect(findMany.mock.calls.every(([a]) => a.take === CLEANUP_BATCH_SIZE)).toBe(true);
    expect(storage.delete).toHaveBeenCalledTimes(200); // each once
  });

  it('the daily run never overlaps itself, and a database outage does not crash the app', async () => {
    const { service, findMany, lines } = setup();
    let release!: () => void;
    findMany.mockImplementationOnce(() => new Promise((r) => (release = () => r([]))));
    const first = service.scheduledRun();
    await service.scheduledRun(); // returns at once while the first is still running
    expect(findMany).toHaveBeenCalledTimes(1);
    release();
    await first;

    findMany.mockRejectedValueOnce(new Error('connection refused'));
    await expect(service.scheduledRun()).resolves.toBeUndefined();
    expect(JSON.parse(lines[lines.length - 1])).toMatchObject({ action: 'cleanup.run', ok: false });

    findMany.mockClear();
    await service.scheduledRun(); // the next day runs again
    expect(findMany).toHaveBeenCalledTimes(2);
  });
});
