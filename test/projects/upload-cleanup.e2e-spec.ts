/**
 * AD-18: the daily clean-up of unused uploads, through the real app against a REAL Postgres and
 * a temporary storage folder. Runs only when TEST_DATABASE_URL points at a disposable, migrated
 * database.
 *
 * Other test files share this database, so every test ages only its own uploads and runs the
 * clean-up at the real time: fresh uploads of other tests are never old enough to go.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Test } from '@nestjs/testing';
import { getStorageToken, ThrottlerStorageService } from '@nestjs/throttler';
import { AttachmentKind, ProjectStatus, Role, User, WorkCategory } from '@prisma/client';
import cookieParser from 'cookie-parser';
import { randomBytes, randomUUID } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import request from 'supertest';
import { GlobalExceptionFilter } from '../../src/common/filters/global-exception.filter';
import { PrismaService } from '../../src/database/prisma/prisma.service';
import {
  FILE_NOT_USABLE,
  ProjectFilesService,
} from '../../src/modules/projects/project-files.service';
import { ProjectStorageService } from '../../src/modules/projects/project-storage.service';
import { UploadCleanupService } from '../../src/modules/projects/upload-cleanup.service';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;
const PDF = Buffer.from('%PDF-1.7\nthe brief');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const OLD = 8 * DAY;

/** A promise that the test opens itself. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { open, opened };
}

d('daily clean-up of unused uploads (AD-18, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let files: ProjectFilesService;
  let storage: ProjectStorageService;
  let cleanup: UploadCleanupService;
  let client: User;
  let storageRoot: string;

  const server = () => app.getHttpServer();
  const auth = () =>
    `Bearer ${app
      .get(JwtService)
      .sign(
        { sub: client.id, email: client.email, role: client.role },
        { secret: process.env.JWT_SECRET, expiresIn: 3600 },
      )}`;
  /** An upload through the real API, made `age` old. */
  const upload = async (age: number, now = Date.now()) => {
    const res = await request(server())
      .post('/api/v1/projects/files')
      .set('Authorization', auth())
      .attach('file', PDF, 'private-name.pdf')
      .expect(201);
    return prisma.taskUpload.update({
      where: { id: res.body.id },
      data: { createdAt: new Date(now - age) },
    });
  };
  const uploads = async (count: number, age = OLD) => {
    const made = [];
    for (let i = 0; i < count; i += 1) made.push(await upload(age));
    return made.sort((a, b) => (a.id < b.id ? -1 : 1)); // the order the job takes them in
  };
  const makeTask = () =>
    prisma.project.create({
      data: {
        projectCode: `AX-${randomBytes(4).toString('hex').toUpperCase()}`,
        clientId: client.id,
        title: 'Blog about solar panels',
        category: WorkCategory.CONTENT_WRITING,
        outcomeDescription: 'Write a blog about solar panels.',
        status: ProjectStatus.AWAITING_QUOTE,
      },
    });
  const attach = (projectId: string, ids: string[]) =>
    prisma.$transaction((tx) => files.attachUploads(tx, client.id, projectId, ids), {
      maxWait: 20_000,
      timeout: 20_000,
    });
  const rowExists = async (id: string) => (await prisma.taskUpload.count({ where: { id } })) === 1;
  const fileExists = (key: string) => fs.existsSync(path.join(storageRoot, key));
  const expectDownload = async (projectId: string, fileId: string) => {
    const link = await request(server())
      .get(`/api/v1/projects/${projectId}/files/${fileId}`)
      .set('Authorization', auth())
      .expect(200);
    const res = await request(server())
      .get(link.body.url)
      .buffer(true)
      .parse((r, done) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect((res.body as Buffer).equals(PDF)).toBe(true);
  };
  /** Runs `before` just before the real deletion of a stored file. Returns the deleted keys. */
  const onDelete = (before: (key: string) => Promise<void> | void) => {
    const real = storage.delete.bind(storage);
    const keys: string[] = [];
    jest.spyOn(storage, 'delete').mockImplementation(async (key: string) => {
      await before(key);
      await real(key);
      keys.push(key);
    });
    return keys;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ad18-storage-'));
    process.env.CHAT_STORAGE_DIR = storageRoot;
    const { AppModule } = await import('../../src/app.module');
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalFilters(new GlobalExceptionFilter());
    await app.init();
    prisma = app.get(PrismaService);
    files = app.get(ProjectFilesService);
    storage = app.get(ProjectStorageService);
    cleanup = app.get(UploadCleanupService);
  }, 60_000);
  beforeEach(async () => {
    const store = app.get<ThrottlerStorageService>(getStorageToken());
    store.storage.clear();
    (store as unknown as { hitExpirations: Map<string, unknown> }).hitExpirations.clear();
    client = await prisma.user.create({
      data: { email: `ad18-${randomBytes(6).toString('hex')}@test.dev`, role: Role.CLIENT },
    });
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await prisma.project.deleteMany({ where: { clientId: client.id } });
    await prisma.user.delete({ where: { id: client.id } }); // uploads go with it
  });
  afterAll(async () => {
    await app?.close();
    fs.rmSync(storageRoot, { recursive: true, force: true });
  });

  it('AC1 (4.8): goes with its file after 7 days, to the millisecond; 6 days 23 hours stays', async () => {
    const now = new Date();
    const at = (age: number) => upload(age, now.getTime());
    const gone = [await at(7 * DAY + 1), await at(30 * DAY)];
    const kept = [await at(7 * DAY), await at(7 * DAY - 1), await at(7 * DAY - HOUR), await at(0)];

    expect(await cleanup.runOnce(now)).toEqual({ deleted: 2, failed: 0 });
    for (const u of gone) {
      expect([await rowExists(u.id), fileExists(u.storageKey)]).toEqual([false, false]);
    }
    for (const u of kept) {
      expect([await rowExists(u.id), fileExists(u.storageKey)]).toEqual([true, true]);
    }
    // Run again: nothing left to do, nothing breaks.
    expect(await cleanup.runOnce(now)).toEqual({ deleted: 0, failed: 0 });
  });

  it('AC2: a file on a task stays and downloads, however old; only its upload row goes', async () => {
    const [old, recent] = await uploads(2, 400 * DAY);
    const task = await makeTask();
    await attach(task.id, [old.id, recent.id]);
    const attachedAt = new Date(Date.now() - 399 * DAY);
    await prisma.taskUpload.update({ where: { id: old.id }, data: { attachedAt } });
    const deleted = onDelete(() => undefined);

    expect(await cleanup.runOnce()).toEqual({ deleted: 1, failed: 0 });
    expect(deleted).toEqual([]);
    expect(await rowExists(old.id)).toBe(false);
    expect(await rowExists(recent.id)).toBe(true); // attached less than 7 days ago
    await expectDownload(task.id, old.id);
    await expectDownload(task.id, recent.id);
    // Without its row the file still cannot be added to a second task.
    await expect(attach((await makeTask()).id, [old.id])).rejects.toMatchObject({ status: 400 });
  });

  it('AC2: files outside the uploads are never touched, even when a row points at them', async () => {
    const task = await makeTask();
    const put = (key: string) => {
      fs.mkdirSync(path.dirname(path.join(storageRoot, key)), { recursive: true });
      fs.writeFileSync(path.join(storageRoot, key), PDF);
      return key;
    };
    const onTask = put(`task-drafts/${randomUUID()}/${randomUUID()}.pdf`); // task from a draft
    const draft = put(`task-drafts/${randomUUID()}/${randomUUID()}.pdf`);
    const foreign = put(`task-files/${randomUUID()}/${randomUUID()}.pdf`);
    const orphan = put(`task-files/${client.id}/${randomUUID()}.pdf`); // no row at all
    const unmarked = await upload(OLD); // on a task, but attached_at was lost
    const attachment = await prisma.projectAttachment.create({
      data: {
        projectId: task.id,
        fileName: 'a.pdf',
        fileUrl: '/x',
        fileType: 'application/pdf',
        fileSize: PDF.length,
        kind: AttachmentKind.BRIEF,
        storageKey: onTask,
      },
    });
    await prisma.projectAttachment.create({
      data: {
        projectId: task.id,
        fileName: 'b.pdf',
        fileUrl: '/x',
        fileType: 'application/pdf',
        fileSize: PDF.length,
        storageKey: unmarked.storageKey,
      },
    });
    await prisma.taskUpload.createMany({
      data: [draft, foreign].map((storageKey) => ({
        clientId: client.id,
        fileName: 'a.pdf',
        fileType: 'application/pdf',
        sizeBytes: PDF.length,
        storageKey,
        createdAt: new Date(Date.now() - OLD),
      })),
    });

    expect(await cleanup.runOnce()).toEqual({ deleted: 0, failed: 3 });
    const all = [onTask, draft, foreign, orphan, unmarked.storageKey];
    expect(all.filter((key) => !fileExists(key))).toEqual([]);
    await expectDownload(task.id, attachment.id);
  });

  it('AC3: a file being added when the job comes by is skipped, and the task keeps it', async () => {
    const u = await upload(OLD);
    const task = await makeTask();
    const added = gate();
    const commit = gate();
    const adding = prisma.$transaction(
      async (tx) => {
        await files.attachUploads(tx, client.id, task.id, [u.id]);
        added.open();
        await commit.opened;
      },
      { timeout: 20_000 },
    );
    await added.opened;
    expect(await cleanup.runOnce()).toEqual({ deleted: 0, failed: 0 }); // does not wait
    commit.open();
    await adding;
    expect(await cleanup.runOnce()).toEqual({ deleted: 0, failed: 0 });
    await expectDownload(task.id, u.id);
  });

  it('AC3: a file added after the job listed it, but before its turn, is kept', async () => {
    const [first, second] = await uploads(2);
    const task = await makeTask();
    const deleted = onDelete(async (key) => {
      if (key === first.storageKey) await attach(task.id, [second.id]); // committed meanwhile
    });
    expect(await cleanup.runOnce()).toEqual({ deleted: 1, failed: 0 });
    expect(deleted).toEqual([first.storageKey]);
    await expectDownload(task.id, second.id);
  });

  it('AC3: when the job is first, the add waits and is refused, and the task gets no dead file', async () => {
    const u = await upload(OLD);
    const task = await makeTask();
    const reached = gate();
    const release = gate();
    onDelete(async () => {
      reached.open();
      await release.opened;
    });
    const run = cleanup.runOnce();
    await reached.opened; // the job holds the row now
    let settled = false;
    const adding = attach(task.id, [u.id]).then(
      () => 'added',
      (e) => e.getResponse().errors[0].reason as string,
    );
    void adding.finally(() => (settled = true));
    await new Promise((r) => setTimeout(r, 300));
    expect(settled).toBe(false); // it waits for the job
    release.open();
    expect(await run).toEqual({ deleted: 1, failed: 0 });
    expect(await adding).toBe(FILE_NOT_USABLE);
    expect(await prisma.projectAttachment.count({ where: { projectId: task.id } })).toBe(0);
    expect(fileExists(u.storageKey)).toBe(false);
  });

  it('AC3: when the job is first but cannot delete the file, the waiting add succeeds', async () => {
    const u = await upload(OLD);
    const task = await makeTask();
    const reached = gate();
    const release = gate();
    onDelete(async () => {
      reached.open();
      await release.opened;
      throw new Error('storage unavailable');
    });
    const run = cleanup.runOnce();
    await reached.opened;
    const adding = attach(task.id, [u.id]);
    release.open();
    expect(await run).toEqual({ deleted: 0, failed: 1 });
    await adding;
    await expectDownload(task.id, u.id);
  });

  it('AC3: many adds against the running job: each file is on its task, or gone and refused', async () => {
    const all = await uploads(20);
    const task = await Promise.all(all.map(() => makeTask()));
    onDelete(() => new Promise((r) => setTimeout(r, 5)));
    const [result, ...added] = await Promise.all([
      cleanup.runOnce(),
      // Backwards, so the two meet in the middle.
      ...all.map((u, i) =>
        new Promise((r) => setTimeout(r, (all.length - i) * 8))
          .then(() => attach(task[i].id, [u.id]))
          .then(
            () => true,
            (e) => {
              expect(e.getStatus()).toBe(400);
              return false;
            },
          ),
      ),
    ]);
    expect(result.failed).toBe(0);
    expect(result.deleted).toBe(added.filter((ok) => !ok).length);
    for (const [i, u] of all.entries()) {
      expect(fileExists(u.storageKey)).toBe(added[i]);
      expect(await prisma.projectAttachment.count({ where: { id: u.id } })).toBe(added[i] ? 1 : 0);
    }
  });

  it('AC4 (9.5): the running app has the job planned once a day, at 03:30 India time', () => {
    const job = app.get(SchedulerRegistry).getCronJob('task-uploads-cleanup');
    const [one, two] = job.nextDates(2).map((date) => date.toJSDate());
    expect(one.toISOString()).toMatch(/T22:00:00\.000Z$/); // 03:30 in India
    expect(two.getTime() - one.getTime()).toBe(DAY);
  });

  it('AC5 (9.6): one failing file stays whole, the others go, and the next run tries it again', async () => {
    const [a, broken, c] = await uploads(3);
    onDelete((key) => {
      if (key === broken.storageKey) throw new Error('storage unavailable');
    });
    expect(await cleanup.runOnce()).toEqual({ deleted: 2, failed: 1 });
    for (const u of [a, c]) {
      expect([await rowExists(u.id), fileExists(u.storageKey)]).toEqual([false, false]);
    }
    expect([await rowExists(broken.id), fileExists(broken.storageKey)]).toEqual([true, true]);

    jest.restoreAllMocks();
    const nextDay = new Date(Date.now() + 1000);
    expect(await cleanup.runOnce(nextDay)).toEqual({ deleted: 1, failed: 0 });
    expect([await rowExists(broken.id), fileExists(broken.storageKey)]).toEqual([false, false]);
  });

  it('AC5: a backlog over several batches is cleared, and a file already gone is no error', async () => {
    const createdAt = new Date(Date.now() - OLD);
    const row = (attachedAt: Date | null) => ({
      clientId: client.id,
      fileName: 'seed.pdf',
      fileType: 'application/pdf',
      sizeBytes: 1,
      storageKey: `task-files/${client.id}/${randomUUID()}.pdf`, // no bytes on the disk
      createdAt,
      attachedAt,
    });
    await prisma.taskUpload.createMany({
      data: [
        ...Array.from({ length: 205 }, () => row(null)),
        ...Array.from({ length: 105 }, () => row(createdAt)),
      ],
    });
    expect(await cleanup.runOnce()).toEqual({ deleted: 310, failed: 0 });
    expect(await prisma.taskUpload.count({ where: { clientId: client.id } })).toBe(0);
  });

  describe('AC6: two servers at the same moment', () => {
    let otherDb: PrismaService;
    let otherServer: UploadCleanupService;
    beforeAll(async () => {
      otherDb = new PrismaService(); // its own connections
      await otherDb.$connect();
      otherServer = new UploadCleanupService(otherDb, storage);
    });
    afterAll(() => otherDb?.$disconnect());

    it('the second passes over the file the first is deleting, and both finish', async () => {
      const [first, ...rest] = await uploads(4);
      const reached = gate();
      const release = gate();
      const deleted = onDelete(async (key) => {
        if (key !== first.storageKey) return;
        reached.open();
        await release.opened;
      });
      const run = cleanup.runOnce();
      await reached.opened;
      expect(await otherServer.runOnce()).toEqual({ deleted: 3, failed: 0 });
      release.open();
      expect(await run).toEqual({ deleted: 1, failed: 0 });
      expect(deleted).toEqual([...rest, first].map((u) => u.storageKey)); // each once
    });

    it('nothing is deleted or counted twice when both run freely', async () => {
      const all = await uploads(20);
      const attachedAt = new Date(Date.now() - OLD);
      const onTask = all.slice(0, 5).map((u) => u.id);
      await prisma.taskUpload.updateMany({ where: { id: { in: onTask } }, data: { attachedAt } });
      const deleted = onDelete(() => new Promise((r) => setTimeout(r, 3)));
      const [a, b] = await Promise.all([cleanup.runOnce(), otherServer.runOnce()]);
      expect([a.failed, b.failed, a.deleted + b.deleted]).toEqual([0, 0, 20]);
      expect([...deleted].sort()).toEqual(
        all
          .slice(5)
          .map((u) => u.storageKey)
          .sort(),
      );
      expect(all.map((u) => fileExists(u.storageKey))).toEqual(all.map((_, i) => i < 5));
    });
  });
});
