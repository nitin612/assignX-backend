/**
 * AD-8: the daily draft clean-up, through the real app (AppModule, real draft and submit API)
 * against a REAL Postgres and a temporary storage folder.
 * Runs only when TEST_DATABASE_URL points at a disposable, migrated database.
 *
 * Other test files share this database, so every test here ages only its own drafts and runs
 * the clean-up at the real time: fresh drafts from other tests are never old enough to go.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { getStorageToken, ThrottlerStorageService } from '@nestjs/throttler';
import { Role } from '@prisma/client';
import cookieParser from 'cookie-parser';
import { randomBytes } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import request from 'supertest';
import { GlobalExceptionFilter } from '../../src/common/filters/global-exception.filter';
import { PrismaService } from '../../src/database/prisma/prisma.service';
import { DraftCleanupService } from '../../src/modules/task-drafts/draft-cleanup.service';
import { DraftStorageService } from '../../src/modules/task-drafts/draft-storage.service';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;
const PDF = Buffer.from('%PDF-1.7\nhello');
const DAY = 24 * 60 * 60 * 1000;
const unique = () => randomBytes(6).toString('hex');

const COMPLETE = {
  category: 'writing',
  description:
    'Write a 1,500 word blog post about solar panels for homes. It is for first-time buyers in Punjab.',
  answers: { writingKind: 'Blog or article', audience: 'Home owners', tone: 'Conversational' },
  timing: '2_3_days',
  urgency: 'standard',
  agreement: { accepted: true, termsVersion: 'tos-2026-12', refundPolicyVersion: 'refund-2026-12' },
};

async function buildApp(): Promise<INestApplication> {
  const { AppModule } = await import('../../src/app.module');
  const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = module.createNestApplication();
  app.use(cookieParser());
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );
  app.useGlobalFilters(new GlobalExceptionFilter());
  await app.init();
  return app;
}

d('daily draft clean-up (AD-8, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let cleanup: DraftCleanupService;
  let storageRoot: string;

  const server = () => app.getHttpServer();
  const folder = (draftId: string) => path.join(storageRoot, 'task-drafts', draftId);
  const filesOnDisk = (draftId: string) =>
    fs.existsSync(folder(draftId)) ? fs.readdirSync(folder(draftId)) : [];
  const age = (draftId: string, field: 'lastChangedAt' | 'submittedAt', ms: number) =>
    prisma.taskDraft.update({
      where: { id: draftId },
      data: { [field]: new Date(Date.now() - ms) },
    });
  const exists = async (draftId: string) =>
    (await prisma.taskDraft.count({ where: { id: draftId } })) === 1;

  /** A guest's draft with one file, made through the real draft API. */
  async function guestDraft() {
    const started = await request(server())
      .post('/api/v1/task-drafts')
      .send({ category: 'writing' })
      .expect(201);
    const cookie = ([] as string[])
      .concat(started.headers['set-cookie'] ?? [])
      .find((c) => c.startsWith('ax_draft='))!
      .split(';')[0];
    await request(server())
      .post('/api/v1/task-drafts/current/files')
      .set('Cookie', cookie)
      .attach('file', PDF, 'brief.pdf')
      .expect(201);
    return { draftId: started.body.id as string, cookie };
  }

  /** A signed-in client with a complete draft and one file. */
  async function clientDraft() {
    const user = await prisma.user.create({
      data: { email: `ad8-${unique()}@test.dev`, role: Role.CLIENT },
    });
    const auth = `Bearer ${await app
      .get(JwtService)
      .signAsync(
        { sub: user.id, email: user.email, role: user.role },
        { secret: process.env.JWT_SECRET },
      )}`;
    const started = await request(server())
      .post('/api/v1/task-drafts')
      .set('Authorization', auth)
      .send({ category: 'writing' })
      .expect(201);
    await request(server())
      .patch('/api/v1/task-drafts/current')
      .set('Authorization', auth)
      .send(COMPLETE)
      .expect(200);
    await request(server())
      .post('/api/v1/task-drafts/current/files')
      .set('Authorization', auth)
      .attach('file', PDF, 'brief.pdf')
      .expect(201);
    return { user, auth, draftId: started.body.id as string };
  }
  const submit = (auth: string) =>
    request(server())
      .post('/api/v1/task-drafts/current/submit')
      .set('Authorization', auth)
      .send({});

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ad8-storage-'));
    process.env.CHAT_STORAGE_DIR = storageRoot;
    app = await buildApp();
    prisma = app.get(PrismaService);
    cleanup = app.get(DraftCleanupService);
  });
  beforeEach(() => {
    const store = app.get<ThrottlerStorageService>(getStorageToken());
    store.storage.clear();
    (store as unknown as { hitExpirations: Map<string, unknown> }).hitExpirations.clear();
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    fs.rmSync(storageRoot, { recursive: true, force: true });
    await app?.close();
  });

  it('AC1 (8.2): an unfinished draft goes with its files after 7 days; one changed 6 days ago stays', async () => {
    const old = await guestDraft();
    const recent = await guestDraft();
    await age(old.draftId, 'lastChangedAt', 7 * DAY + 60_000);
    await age(recent.draftId, 'lastChangedAt', 6 * DAY);
    expect(filesOnDisk(old.draftId)).toHaveLength(1);

    const result = await cleanup.runOnce();
    expect(result.unfinished.deleted).toBeGreaterThanOrEqual(1);
    expect(result.unfinished.failed).toBe(0);

    expect(await exists(old.draftId)).toBe(false);
    expect(await prisma.taskDraftFile.count({ where: { draftId: old.draftId } })).toBe(0);
    expect(fs.existsSync(folder(old.draftId))).toBe(false);
    const gone = await request(server())
      .get('/api/v1/task-drafts/current')
      .set('Cookie', old.cookie)
      .expect(200);
    expect(gone.body).toEqual({ draft: null }); // the visitor's form is empty again

    expect(await exists(recent.draftId)).toBe(true);
    expect(filesOnDisk(recent.draftId)).toHaveLength(1);
    const kept = await request(server())
      .get('/api/v1/task-drafts/current')
      .set('Cookie', recent.cookie)
      .expect(200);
    expect(kept.body.draft.id).toBe(recent.draftId);
  });

  it('AC2 (8.4): a submitted draft keeps working for repeats, then only its row goes; the task keeps its file', async () => {
    const c = await clientDraft();
    const first = await submit(c.auth).expect(201);
    const taskId = first.body.id as string;

    await cleanup.runOnce(); // a fresh submission is not touched
    expect(await exists(c.draftId)).toBe(true);
    const again = await submit(c.auth).expect(200); // a repeat still finds the same task (7.16)
    expect(again.body.id).toBe(taskId);

    await age(c.draftId, 'submittedAt', 6 * DAY);
    await cleanup.runOnce();
    expect(await exists(c.draftId)).toBe(true); // 6 days: kept

    await age(c.draftId, 'submittedAt', 7 * DAY + 60_000);
    const result = await cleanup.runOnce();
    expect(result.submitted.deleted).toBeGreaterThanOrEqual(1);
    expect(await exists(c.draftId)).toBe(false);

    const task = await prisma.project.findUniqueOrThrow({
      where: { id: taskId },
      include: { attachments: true },
    });
    expect(task.attachments).toHaveLength(1);
    expect(task.attachments[0].draftFileId).toBeNull();
    const key = task.attachments[0].storageKey!;
    expect(fs.existsSync(path.join(storageRoot, key))).toBe(true); // the file is still there
    const stream = await app.get(DraftStorageService).open(key);
    expect(stream).not.toBeNull();
    stream!.destroy();
  });

  it('AC3 (8.5): a deleted account loses its unfinished draft and files on the next run, at any age', async () => {
    // Marked as deleted only now: a deleted account cannot use the API any more.
    const gone = await clientDraft();
    await prisma.user.update({ where: { id: gone.user.id }, data: { deletedAt: new Date() } });
    const active = await clientDraft();

    const result = await cleanup.runOnce();
    expect(result.deleted_account.deleted).toBeGreaterThanOrEqual(1);
    expect(await exists(gone.draftId)).toBe(false);
    expect(fs.existsSync(folder(gone.draftId))).toBe(false);
    expect(await prisma.user.count({ where: { id: gone.user.id } })).toBe(1); // the account stays

    expect(await exists(active.draftId)).toBe(true);
    expect(filesOnDisk(active.draftId)).toHaveLength(1);
  });

  it('AC4 (8.8): a storage error on one draft keeps it whole, the others go, and the next run retries it', async () => {
    const drafts = await Promise.all([guestDraft(), guestDraft(), guestDraft()]);
    for (const { draftId } of drafts) await age(draftId, 'lastChangedAt', 8 * DAY);
    const broken = drafts[1].draftId;

    const storage = app.get(DraftStorageService);
    const real = storage.deleteDraftFolder.bind(storage);
    jest.spyOn(storage, 'deleteDraftFolder').mockImplementation(async (id: string) => {
      if (id === broken) throw new Error('storage unavailable');
      return real(id);
    });
    const first = await cleanup.runOnce();
    expect(first.unfinished.failed).toBe(1);
    expect(await exists(drafts[0].draftId)).toBe(false);
    expect(await exists(drafts[2].draftId)).toBe(false);
    expect(await exists(broken)).toBe(true);
    expect(await prisma.taskDraftFile.count({ where: { draftId: broken } })).toBe(1);
    expect(filesOnDisk(broken)).toHaveLength(1);

    jest.restoreAllMocks();
    const second = await cleanup.runOnce();
    expect(second.unfinished.failed).toBe(0);
    expect(await exists(broken)).toBe(false);
    expect(fs.existsSync(folder(broken))).toBe(false);
  });

  it('a draft being submitted at that moment is skipped, and deleted on a later run if still old', async () => {
    const c = await clientDraft();
    await age(c.draftId, 'lastChangedAt', 8 * DAY);
    let release!: () => void;
    let locked!: () => void;
    const holding = new Promise<void>((r) => (locked = r));
    // Hold the same row lock a submit takes, as if a submit were in the middle of its work.
    const busy = prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM task_drafts WHERE id = ${c.draftId}::uuid FOR UPDATE`;
        locked();
        await new Promise<void>((r) => (release = r));
      },
      { timeout: 20_000 },
    );
    await holding;
    await cleanup.runOnce();
    expect(await exists(c.draftId)).toBe(true);
    expect(filesOnDisk(c.draftId)).toHaveLength(1);
    release();
    await busy;

    await cleanup.runOnce();
    expect(await exists(c.draftId)).toBe(false);
  });

  it('a submit that comes while the clean-up holds the draft gets "not found" and makes no task', async () => {
    const c = await clientDraft();
    await age(c.draftId, 'lastChangedAt', 8 * DAY);
    const storage = app.get(DraftStorageService);
    const real = storage.deleteDraftFolder.bind(storage);
    let release!: () => void;
    let inside!: () => void;
    const reached = new Promise<void>((r) => (inside = r));
    jest.spyOn(storage, 'deleteDraftFolder').mockImplementation(async (id: string) => {
      if (id === c.draftId) {
        inside();
        await new Promise<void>((r) => (release = r));
      }
      return real(id);
    });

    const run = cleanup.runOnce();
    await reached; // the clean-up holds the row lock now
    const late = submit(c.auth).then((r) => r);
    await new Promise((r) => setTimeout(r, 300)); // the submit is now waiting for the lock
    release();
    await run;
    const res = await late;
    expect(res.status).toBe(404);
    expect(await prisma.project.count({ where: { clientId: c.user.id } })).toBe(0);
    expect(await exists(c.draftId)).toBe(false);
  });
});
