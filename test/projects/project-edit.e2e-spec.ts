/**
 * AD-16: edit a task until it has a quote, through the real app (AppModule, global pipe, error
 * filter and logging as in main.ts) against a REAL Postgres and a temporary storage folder.
 * Runs only when TEST_DATABASE_URL points at a disposable, migrated database.
 *
 * No quote code exists yet, so the race tests write what it will write, in real transactions
 * that follow the shared rule: lock the project row first, then check and save.
 */
import { ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { getStorageToken, ThrottlerStorageService } from '@nestjs/throttler';
import { Prisma, ProjectStatus, Role, TaskCategory, User, WorkCategory } from '@prisma/client';
import cookieParser from 'cookie-parser';
import { randomBytes, randomUUID } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import request from 'supertest';
import { GlobalExceptionFilter } from '../../src/common/filters/global-exception.filter';
import { LoggingInterceptor } from '../../src/common/interceptors/logging.interceptor';
import { PrismaService } from '../../src/database/prisma/prisma.service';
import { ChatLifecycleService } from '../../src/modules/chat/chat-lifecycle.service';
import { DraftCleanupService } from '../../src/modules/task-drafts/draft-cleanup.service';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

const MB = 1024 * 1024;
const HOUR_MS = 60 * 60_000;
const PDF = Buffer.from('%PDF-1.7\nthe brief');
const unique = () => randomBytes(5).toString('hex');
const HAS_QUOTE =
  'This task can no longer be edited because it already has a quote. Please message your coordinator.';
const CLOSED = 'This task is closed and can no longer be edited.';
const ANSWERS = { writingKind: 'Blog or article', audience: 'Home owners', tone: 'Formal' };

d('edit a task (AD-16, e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let storageRoot: string;
  const logged: string[] = [];
  type Who = 'client' | 'other' | 'supervisor' | 'qqd' | 'support' | 'admin' | 'founder' | 'doer';
  let users: Record<Who, User>;

  const auth = (user: User) =>
    `Bearer ${app
      .get(JwtService)
      .sign(
        { sub: user.id, email: user.email, role: user.role },
        { secret: process.env.JWT_SECRET, expiresIn: 3600 },
      )}`;
  const call = (method: 'get' | 'post' | 'patch' | 'delete', p: string, user = users.client) =>
    request(app.getHttpServer())[method](`/api/v1${p}`).set('Authorization', auth(user));
  const edit = (id: string, body?: object, user?: User) =>
    call('patch', `/projects/${id}`, user).send(body);
  const upload = async (name = 'brief.pdf', user = users.client) =>
    (
      await call('post', '/projects/files', user)
        .attach('file', PDF, { filename: name })
        .expect(201)
    ).body.id as string;

  const makeTask = (over: Partial<Prisma.ProjectUncheckedCreateInput> = {}) =>
    prisma.project.create({
      data: {
        projectCode: `AX-${randomBytes(4).toString('hex').toUpperCase()}`,
        clientId: users.client.id,
        title: 'Blog about solar panels',
        category: WorkCategory.CONTENT_WRITING,
        taskCategory: TaskCategory.WRITING_CONTENT,
        outcomeDescription: 'Write a 1,500 word blog about solar panels.',
        categoryAnswers: ANSWERS,
        extraNotes: 'Use simple English.',
        timing: 'TWO_TO_THREE_DAYS',
        deadlineAt: new Date('2026-12-20T18:29:59.000Z'),
        deadlineDate: new Date('2026-12-20T00:00:00.000Z'),
        clientTimeZone: 'Asia/Kolkata',
        urgency: 'EXPRESS',
        termsAcceptedAt: new Date('2026-12-17T08:00:00.000Z'),
        termsVersion: 'tos-2026-12',
        refundPolicyVersion: 'refund-2026-12',
        status: ProjectStatus.AWAITING_QUOTE,
        ...over,
      },
    });
  const row = (id: string) =>
    prisma.project.findUniqueOrThrow({
      where: { id },
      include: { attachments: { orderBy: { id: 'asc' } } },
    });
  const audits = (id: string) =>
    prisma.auditLog.findMany({ where: { targetId: id }, orderBy: { createdAt: 'asc' } });
  const storedPath = async (fileId: string) => {
    const file = await prisma.projectAttachment.findUniqueOrThrow({ where: { id: fileId } });
    return path.join(storageRoot, file.storageKey!);
  };
  /** Files on a task that exist only in the database, for the limits. */
  const seedFiles = (projectId: string, sizes: number[]) =>
    prisma.projectAttachment.createManyAndReturn({
      data: sizes.map((fileSize) => ({
        projectId,
        fileName: 'seed.pdf',
        fileUrl: '/x',
        fileType: 'application/pdf',
        fileSize,
        storageKey: `task-files/${users.client.id}/${randomUUID()}.pdf`,
      })),
      select: { id: true },
    });
  const fieldsOf = (body: { errors?: { field: string }[] }) =>
    (body.errors ?? []).map((e) => e.field).sort();
  const refusedWith = async (id: string, body: object, fields: string[]) => {
    const before = await row(id);
    const res = await edit(id, body).expect(400);
    expect(fieldsOf(res.body)).toEqual([...fields].sort());
    expect(res.body.message).toBe('Some fields are not valid');
    expect(await row(id)).toEqual(before);
    expect(await audits(id)).toEqual([]);
    return res;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ad16-storage-'));
    process.env.CHAT_STORAGE_DIR = storageRoot;
    const { AppModule } = await import('../../src/app.module');
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication<NestExpressApplication>();
    const keep = (...parts: unknown[]) =>
      void logged.push(
        parts
          .map((p) => (p instanceof Error ? String(p.stack) : (JSON.stringify(p) ?? '')))
          .join(' '),
      );
    app.useLogger({ log: keep, warn: keep, error: keep, debug: keep, verbose: keep, fatal: keep });
    app.setGlobalPrefix('api/v1');
    app.use(cookieParser());
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    app.useGlobalFilters(new GlobalExceptionFilter());
    app.useGlobalInterceptors(new LoggingInterceptor());
    await app.listen(0); // one server for the parallel requests
    prisma = app.get(PrismaService);

    const make = (role: Role) =>
      prisma.user.create({
        data: { email: `ad16-${role.toLowerCase()}-${unique()}@test.dev`, role },
      });
    users = {
      client: await make(Role.CLIENT),
      other: await make(Role.CLIENT),
      supervisor: await make(Role.SUPERVISOR),
      qqd: await make(Role.QQD),
      support: await make(Role.SUPPORT),
      admin: await make(Role.ADMIN),
      founder: await make(Role.FOUNDER),
      doer: await make(Role.DOER),
    };
  }, 60_000);

  beforeEach(async () => {
    logged.length = 0;
    const store = app.get<ThrottlerStorageService>(getStorageToken());
    store.storage.clear();
    (store as unknown as { hitExpirations: Map<string, unknown> }).hitExpirations.clear();
    // The limit of 60 uploads an hour counts rows.
    await prisma.taskUpload.deleteMany({ where: { clientId: users.client.id } });
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (users) {
      const clientId = { in: Object.values(users).map((u) => u.id) };
      await prisma.project.deleteMany({ where: { clientId } });
      await prisma.taskDraft.deleteMany({ where: { clientId } });
      await prisma.taskUpload.deleteMany({ where: { clientId } });
      // The users stay: audit_logs is append-only, so a user with an entry cannot be deleted.
    }
    await app?.close();
    fs.rmSync(storageRoot, { recursive: true, force: true });
  });

  describe('who', () => {
    it.each([ProjectStatus.UNDER_REVIEW, ProjectStatus.AWAITING_QUOTE])(
      'AC1: the client edits their own task in %s',
      async (status) => {
        const task = await makeTask({ status });
        const res = await edit(task.id, { extraNotes: 'More' }).expect(200);
        expect(res.body.brief.extraNotes).toBe('More');
        expect((await row(task.id)).status).toBe(status);
      },
    );

    it('AC1: another client, a founder who did not make it, a missing task and a draft give 404', async () => {
      const task = await makeTask();
      const draft = await makeTask({ status: ProjectStatus.DRAFT });
      const cases: [User, string][] = [
        [users.other, task.id],
        [users.founder, task.id],
        [users.client, randomUUID()],
        [users.client, 'abc'],
        [users.client, draft.id],
      ];
      for (const [user, id] of cases) {
        // Also with a wrong body: nothing tells that the task exists.
        for (const body of [{ extraNotes: 'More' }, { nope: 1 }]) {
          const res = await edit(id, body, user).expect(404);
          expect(res.body.message).toBe('task not found');
          expect(res.body).not.toHaveProperty('errors');
        }
      }
      expect((await row(task.id)).extraNotes).toBe('Use simple English.');
      const own = await makeTask({ clientId: users.founder.id });
      await edit(own.id, { extraNotes: 'More' }, users.founder).expect(200);
    });

    it('AC1: staff and doers get "access denied", and no sign-in gives 401', async () => {
      const task = await makeTask();
      for (const who of ['supervisor', 'qqd', 'support', 'admin', 'doer'] as const) {
        const res = await edit(task.id, { extraNotes: 'More' }, users[who]).expect(403);
        expect(res.body.message).toMatch(/^access denied/i);
      }
      await request(app.getHttpServer())
        .patch(`/api/v1/projects/${task.id}`)
        .send({ extraNotes: 'More' })
        .expect(401);
      expect((await row(task.id)).extraNotes).toBe('Use simple English.');
      expect(await audits(task.id)).toEqual([]);
    });
  });

  it('AC2, AC6, AC9, AC10: every field changes; the answer is the full details; one record', async () => {
    const task = await makeTask();
    const notify = jest.spyOn(app.get(ChatLifecycleService), 'notifyProjectChanged');
    const fileId = await upload('new.pdf');
    const start = Date.now();
    const res = await edit(task.id, {
      title: 'A new title',
      description: ' Write a 2,000 word blog about wind power. ',
      answers: { audience: 'Schools', keywords: 'wind' },
      extraNotes: 'British spelling',
      timing: 'custom',
      customDate: '2099-01-15',
      timeZone: 'America/New_York',
      urgency: 'urgent',
      fileIds: [fileId],
    }).expect(200);

    const details = await call('get', `/projects/${task.id}`).expect(200);
    expect(res.body).toEqual(details.body);
    expect(res.body).toMatchObject({
      id: task.id,
      code: task.projectCode,
      title: 'A new title',
      status: 'awaiting_quote',
      category: { slug: 'writing' },
      brief: {
        description: 'Write a 2,000 word blog about wind power.',
        extraNotes: 'British spelling',
        urgency: 'URGENT',
        timing: 'custom',
        customDate: '2099-01-15',
        deadlineUtc: '2099-01-16T04:59:59.000Z',
        clientTimeZone: 'America/New_York',
        attachments: [{ id: fileId, fileName: 'new.pdf' }],
        agreement: { acceptedAt: '2026-12-17T08:00:00.000Z', termsVersion: 'tos-2026-12' },
      },
      allowedActions: ['edit', 'cancel'],
    });
    const saved = await row(task.id);
    expect(saved.categoryAnswers).toEqual({ ...ANSWERS, audience: 'Schools', keywords: 'wind' });
    expect(saved).toMatchObject({
      deadlineDate: new Date('2099-01-15T00:00:00Z'),
      timelineType: 'DEADLINE',
    });
    expect(saved.updatedAt.getTime()).toBeGreaterThanOrEqual(start);
    expect(notify.mock.calls).toEqual([[task.id]]);

    const records = await audits(task.id);
    expect(records).toEqual([
      {
        id: expect.any(String),
        actorId: users.client.id,
        role: 'CLIENT',
        action: 'PROJECT_EDITED',
        targetType: 'project',
        targetId: task.id,
        beforeJson: null,
        afterJson: { fields: expect.any(Array) },
        ip: null,
        createdAt: expect.any(Date),
      },
    ]);
    expect(records[0].createdAt.getTime()).toBeGreaterThanOrEqual(start - 1000);
    expect((records[0].afterJson as { fields: string[] }).fields.sort()).toEqual([
      'answers',
      'customDate',
      'description',
      'extraNotes',
      'fileIds',
      'timeZone',
      'timing',
      'title',
      'urgency',
    ]);
  });

  it('AC2, AC4, AC8: a new description changes only the description, not the title or deadline', async () => {
    const task = await makeTask();
    const before = await row(task.id);
    await edit(task.id, { description: 'Write a long blog about wind power.' }).expect(200);
    const after = await row(task.id);
    expect(after).toEqual({
      ...before,
      outcomeDescription: 'Write a long blog about wind power.',
      updatedAt: after.updatedAt,
    });
    expect(after.updatedAt.getTime()).toBeGreaterThan(task.updatedAt.getTime());
  });

  it('AC3: category, code, status, agreement and unknown fields are refused by name', async () => {
    const task = await makeTask();
    const bodies: Record<string, unknown> = {
      category: 'design',
      code: 'AX-000000',
      status: 'completed',
      agreement: { accepted: true },
      projectCode: 'AX-000000',
      step: 2,
      quoteAmountMinor: 1,
    };
    for (const [field, value] of Object.entries(bodies)) {
      await refusedWith(task.id, { [field]: value, extraNotes: 'More' }, [field]);
    }
  });

  it('AC4: an optional field sent as null or "" is cleared, the rest stays', async () => {
    for (const empty of [null, '']) {
      const task = await makeTask({ categoryAnswers: { ...ANSWERS, keywords: 'solar' } });
      const res = await edit(task.id, {
        extraNotes: empty,
        timing: empty,
        customDate: empty,
        urgency: empty,
        answers: { keywords: empty },
      }).expect(200);
      expect(res.body.brief).toMatchObject({
        description: task.outcomeDescription,
        extraNotes: null,
        timing: 'none',
        deadlineUtc: null,
        urgency: 'STANDARD',
      });
      expect(await row(task.id)).toMatchObject({
        title: task.title,
        categoryAnswers: ANSWERS,
        deadlineDate: null,
      });
    }
  });

  it('AC5: changed fields follow the create rules, and required ones cannot be cleared', async () => {
    const task = await makeTask();
    for (const description of ['', null, '   ', 'too short', 'x'.repeat(3001), 5]) {
      await refusedWith(task.id, { description }, ['description']);
    }
    await refusedWith(task.id, { answers: { tone: '' } }, ['answers.tone']);
    await refusedWith(task.id, { answers: { audience: null } }, ['answers.audience']);
    await refusedWith(task.id, { answers: { wordCount: '1.5' } }, ['answers.wordCount']);
    await refusedWith(task.id, { answers: { platform: 'x' } }, ['answers.platform']);
    await refusedWith(task.id, { extraNotes: 'x'.repeat(1001) }, ['extraNotes']);
    await refusedWith(task.id, { timing: 'custom' }, ['customDate']);
    await refusedWith(task.id, { timing: 'custom', customDate: '2020-01-01' }, ['customDate']);
    await refusedWith(task.id, { title: 'abc' }, ['title']);
  });

  it('AC5: a saved date that has passed does not block an edit of something else', async () => {
    const task = await makeTask({ timing: 'CUSTOM_DATE', customDate: new Date('2026-01-10') });
    await edit(task.id, { extraNotes: 'More' }).expect(200);
    const saved = await row(task.id);
    expect(saved.deadlineAt).toEqual(task.deadlineAt);
    await edit(task.id, { customDate: '2026-01-11' }).expect(400);
  });

  describe('files', () => {
    it('AC7: adds and removes in one edit; the removed file is gone from storage', async () => {
      const task = await makeTask();
      const [a, b, c] = [await upload('a.pdf'), await upload('b.pdf'), await upload('c.pdf')];
      await edit(task.id, { fileIds: [a, b] }).expect(200);
      const [pathA, pathB] = [await storedPath(a), await storedPath(b)];
      const res = await edit(task.id, { fileIds: [b, c, c] }).expect(200);
      const ids = res.body.brief.attachments.map((f: { id: string }) => f.id);
      expect(ids.sort()).toEqual([b, c].sort());
      expect(fs.existsSync(pathA)).toBe(false);
      expect(fs.existsSync(pathB)).toBe(true);
      expect(fs.existsSync(await storedPath(c))).toBe(true);
      await call('get', `/projects/${task.id}/files/${a}`).expect(404);
      // Its bytes are gone, so it cannot come back.
      const again = await edit(task.id, { fileIds: [a, b] }).expect(400);
      expect(fieldsOf(again.body)).toEqual(['fileIds']);
      // Not sent: the files stay. Empty: all go.
      await edit(task.id, { extraNotes: 'More' }).expect(200);
      expect((await row(task.id)).attachments).toHaveLength(2);
      await edit(task.id, { fileIds: [] }).expect(200);
      expect((await row(task.id)).attachments).toHaveLength(0);
      expect(fs.existsSync(pathB)).toBe(false);
    });

    it('AC7: the limits count the files left', async () => {
      const task = await makeTask();
      const seeded = (await seedFiles(task.id, Array(8).fill(1000))).map((f) => f.id);
      const added = await upload();
      await refusedWith(task.id, { fileIds: [...seeded, added] }, ['fileIds']);
      await edit(task.id, { fileIds: [...seeded.slice(1), added] }).expect(200);
      expect((await row(task.id)).attachments).toHaveLength(8);

      const big = await makeTask();
      const four = (await seedFiles(big.id, Array(4).fill(25 * MB))).map((f) => f.id);
      const more = await upload();
      await refusedWith(big.id, { fileIds: [...four, more] }, ['fileIds']);
      await edit(big.id, { fileIds: [...four.slice(1), more] }).expect(200);
    });

    it("AC7: another client's file, a file of another task and a link are refused", async () => {
      const task = await makeTask();
      const used = await upload();
      await edit((await makeTask()).id, { fileIds: [used] }).expect(200);
      const foreign = await upload('x.pdf', users.other);
      const chatFile = await prisma.projectAttachment.create({
        data: {
          projectId: task.id,
          fileName: 'chat.pdf',
          fileUrl: '/x',
          fileType: 'application/pdf',
          fileSize: 1,
          kind: 'CHAT',
        },
      });
      for (const id of [used, foreign, chatFile.id, randomUUID(), 'https://example.com/a.pdf']) {
        await refusedWith(task.id, { fileIds: [id] }, ['fileIds']);
      }
      await edit(task.id, { fileIds: [] }).expect(200);
      expect((await row(task.id)).attachments.map((f) => f.id)).toEqual([chatFile.id]);
    });

    it('AC7: a task made from a draft: the file goes, and nothing about drafts breaks', async () => {
      const agent = request.agent(app.getHttpServer());
      const send = (method: 'get' | 'post' | 'patch', p: string) =>
        agent[method](`/api/v1${p}`).set('Authorization', auth(users.client));
      await send('post', '/task-drafts').send({ category: 'writing' }).expect(201);
      await send('patch', '/task-drafts/current')
        .send({
          description: 'Write a 1,500 word blog about solar panels.',
          answers: ANSWERS,
          agreement: { accepted: true, termsVersion: 't', refundPolicyVersion: 'r' },
        })
        .expect(200);
      for (const name of ['one.pdf', 'two.pdf']) {
        await send('post', '/task-drafts/current/files').attach('file', PDF, name).expect(201);
      }
      const draftFiles = (await send('get', '/task-drafts/current/files').expect(200)).body as {
        id: string;
        name: string;
      }[];
      const oldId = draftFiles.find((f) => f.name === 'one.pdf')!.id;
      const oldLink = await send('post', `/task-drafts/current/files/${oldId}/link`);
      expect(oldLink.body.url).toEqual(expect.any(String));
      const task = (await send('post', '/task-drafts/current/submit').send({}).expect(201)).body;
      const draft = await prisma.taskDraft.findFirstOrThrow({
        where: { submittedProjectId: task.id },
      });

      const [one, two] = ['one.pdf', 'two.pdf'].map(
        (name) => task.files.find((f: { name: string }) => f.name === name).id as string,
      );
      const [pathOne, pathTwo] = [await storedPath(one), await storedPath(two)];
      await agent.get(oldLink.body.url).expect(200);
      const taskLink = await send('post', `/tasks/${task.id}/files/${one}/link`).expect(200);
      const added = await upload('three.pdf');
      await edit(task.id, { fileIds: [two, added] }).expect(200);

      expect(fs.existsSync(pathOne)).toBe(false);
      expect(fs.existsSync(pathTwo)).toBe(true);
      // No link made before the edit opens the file, and all of them answer "not found".
      await agent.get(oldLink.body.url).expect(404);
      await agent.get(taskLink.body.url).expect(404);
      await send('post', `/tasks/${task.id}/files/${one}/link`).expect(404);
      // The draft is finished, so its routes show nothing; a repeated submit gives the same task.
      expect((await send('get', '/task-drafts/current').expect(200)).body.draft).toBeNull();
      const repeat = await send('post', '/task-drafts/current/submit').send({}).expect(200);
      expect(repeat.body.id).toBe(task.id);
      expect(repeat.body.files.map((f: { name: string }) => f.name)).toEqual(['two.pdf']);

      // The clean-up removes the draft and both of its file rows, and keeps the task's file.
      expect(await prisma.taskDraftFile.count({ where: { draftId: draft.id } })).toBe(2);
      await prisma.taskDraft.update({
        where: { id: draft.id },
        data: { submittedAt: new Date(Date.now() - 8 * 24 * HOUR_MS) },
      });
      const cleaned = await app.get(DraftCleanupService).runOnce();
      expect(cleaned.submitted.failed).toBe(0);
      expect(await prisma.taskDraft.count({ where: { id: draft.id } })).toBe(0);
      expect(await prisma.taskDraftFile.count({ where: { draftId: draft.id } })).toBe(0);
      expect(fs.existsSync(pathTwo)).toBe(true);
      // And a file whose draft is gone can still be removed.
      await edit(task.id, { fileIds: [] }).expect(200);
      expect(fs.existsSync(pathTwo)).toBe(false);
    });
  });

  it('AC8: the deadline is counted from the edit, in the saved or the sent time zone', async () => {
    const task = await makeTask();
    const before = Date.now();
    const res = await edit(task.id, { timing: '24h' }).expect(200);
    const deadline = Date.parse(res.body.brief.deadlineUtc);
    expect(deadline).toBeGreaterThanOrEqual(before + 24 * HOUR_MS);
    expect(deadline).toBeLessThanOrEqual(Date.now() + 24 * HOUR_MS);
    // The same timing sent again, with something else, is no change.
    const same = await edit(task.id, { timing: '24h', extraNotes: 'More' }).expect(200);
    expect(same.body.brief.deadlineUtc).toBe(res.body.brief.deadlineUtc);

    const india = await edit(task.id, { timing: 'custom', customDate: '2099-06-01' }).expect(200);
    expect(india.body.brief.deadlineUtc).toBe('2099-06-01T18:29:59.000Z');
    const japan = await edit(task.id, { customDate: '2099-06-02', timeZone: 'Asia/Tokyo' });
    expect(japan.body.brief).toMatchObject({
      deadlineUtc: '2099-06-02T14:59:59.000Z',
      clientTimeZone: 'Asia/Tokyo',
    });
    const none = await edit(task.id, { timing: 'none' }).expect(200);
    expect(none.body.brief.deadlineUtc).toBeNull();
  });

  it('AC10: an edit that changes nothing leaves no record and no new changed time', async () => {
    const task = await makeTask();
    for (const body of [{}, { urgency: 'express', description: task.outcomeDescription }]) {
      await edit(task.id, body).expect(200);
    }
    expect((await row(task.id)).updatedAt).toEqual(task.updatedAt);
    expect(await audits(task.id)).toEqual([]);
  });

  it('AC11: with a quote, or closed, the edit is refused and nothing changes', async () => {
    const cases: [ProjectStatus, string][] = [
      [ProjectStatus.AWAITING_PAYMENT, HAS_QUOTE],
      [ProjectStatus.IN_PROGRESS, HAS_QUOTE],
      [ProjectStatus.IN_REVIEW, HAS_QUOTE],
      [ProjectStatus.DELIVERED, HAS_QUOTE],
      [ProjectStatus.REVISION_REQUESTED, HAS_QUOTE],
      [ProjectStatus.COMPLETED, CLOSED],
      [ProjectStatus.CANCELLED, CLOSED],
    ];
    const fileId = await upload();
    for (const [status, message] of cases) {
      const task = await makeTask({ status, quoteAmountMinor: 100, quoteCurrency: 'INR' });
      const before = await row(task.id);
      const res = await edit(task.id, { extraNotes: 'More', fileIds: [fileId] }).expect(409);
      expect(res.body.message).toBe(message);
      expect(await row(task.id)).toEqual(before);
      expect(await audits(task.id)).toEqual([]);
    }
    const free = await prisma.taskUpload.findUniqueOrThrow({ where: { id: fileId } });
    expect(free.attachedAt).toBeNull();
  });

  it('AC12: one answer names every wrong field, and no file is added or removed', async () => {
    const [kept, added] = [await upload('kept.pdf'), await upload('added.pdf')];
    const target = await makeTask();
    await edit(target.id, { fileIds: [kept] }).expect(200);
    const before = await row(target.id);
    const keptPath = await storedPath(kept);

    // The files are right, other fields are wrong.
    const res = await edit(target.id, {
      description: '',
      urgency: 'now',
      answers: { tone: 'Rude', colour: 'red' },
      category: 'design',
      extraNotes: 'fine',
      fileIds: [added],
    }).expect(400);
    expect(fieldsOf(res.body)).toEqual([
      'answers.colour',
      'answers.tone',
      'category',
      'description',
      'urgency',
    ]);
    // The files are wrong too.
    const both = await edit(target.id, { title: 'abc', fileIds: [added, randomUUID()] });
    expect([both.status, fieldsOf(both.body)]).toEqual([400, ['fileIds', 'title']]);

    expect(await row(target.id)).toEqual(before);
    expect(fs.existsSync(keptPath)).toBe(true);
    const upl = await prisma.taskUpload.findUniqueOrThrow({ where: { id: added } });
    expect(upl.attachedAt).toBeNull();
    expect(await audits(target.id)).toHaveLength(1); // only the first, right edit
  });

  it('a failed save keeps everything, files included, and trying again works', async () => {
    const task = await makeTask();
    const [old, added] = [await upload('old.pdf'), await upload('added.pdf')];
    await edit(task.id, { fileIds: [old] }).expect(200);
    const before = await row(task.id);
    const oldPath = await storedPath(old);
    const mark = `notes-${unique()}`;
    const body = { extraNotes: mark, fileIds: [added] };
    await prisma.$executeRaw`
      ALTER TABLE audit_logs ADD CONSTRAINT ad16_refuse
      CHECK (action <> 'PROJECT_EDITED') NOT VALID`;
    try {
      const res = await edit(task.id, body).expect(500);
      expect(res.body.message).toBe('could not save the changes, please try again');
    } finally {
      await prisma.$executeRaw`ALTER TABLE audit_logs DROP CONSTRAINT ad16_refuse`;
    }
    expect(await row(task.id)).toEqual(before);
    expect(fs.existsSync(oldPath)).toBe(true);
    expect(logged.join('\n')).not.toContain(mark);
    await edit(task.id, body).expect(200);
    expect(fs.existsSync(oldPath)).toBe(false);
  });

  it('AC15: records and logs hold no text, and nothing can delete the records', async () => {
    const mark = `secret-${unique()}`;
    const task = await makeTask();
    const closed = await makeTask({ status: ProjectStatus.COMPLETED });
    const fileId = await upload(`${mark}.pdf`);
    const body = {
      title: `Title ${mark}`,
      description: `Write a long blog about wind power ${mark}.`,
      extraNotes: mark,
      answers: { audience: mark },
      fileIds: [fileId],
    };
    await edit(task.id, { ...body, answers: { tone: mark } }).expect(400);
    await edit(task.id, { ...body, [mark]: mark }).expect(400);
    await edit(closed.id, body).expect(409);
    await edit(task.id, body, users.other).expect(404);
    await edit(task.id, body).expect(200);
    await edit(task.id, { title: null, fileIds: [], extraNotes: null }).expect(200);
    await call('post', `/projects/${task.id}/cancel`).send({ reason: mark }).expect(200);

    expect(logged.some((line) => line.includes(task.id))).toBe(true);
    expect(logged.join('\n')).not.toContain(mark);
    const records = await audits(task.id);
    expect(records.map((r) => r.action)).toEqual([
      'PROJECT_EDITED',
      'PROJECT_EDITED',
      'PROJECT_CANCELLED',
    ]);
    expect(JSON.stringify(records)).not.toContain(mark);
    await expect(prisma.auditLog.deleteMany({ where: { targetId: task.id } })).rejects.toThrow(
      /append-only/,
    );
  });

  describe('at the same moment', () => {
    type Tx = Prisma.TransactionClient;
    const lock = async (tx: Tx, id: string) =>
      (
        await tx.$queryRaw<{ status: ProjectStatus; notes: string | null }[]>`
          SELECT status, extra_notes AS notes FROM projects WHERE id = ${id}::uuid FOR UPDATE`
      )[0];
    const setQuote = (tx: Tx, id: string) =>
      tx.project.update({
        where: { id },
        data: {
          status: ProjectStatus.AWAITING_PAYMENT,
          quoteAmountMinor: 5000,
          quoteCurrency: 'INR',
          quoteVersion: { increment: 1 },
        },
      });
    /** What quote code must do. Returns the brief the price was based on. */
    const quote = (id: string) =>
      prisma.$transaction(async (tx) => {
        const { notes } = await lock(tx, id);
        await setQuote(tx, id);
        return notes;
      });
    const untilWaiting = async (count: number) => {
      for (let i = 0; i < 200; i++) {
        const [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
          SELECT count(*)::int AS waiting FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`;
        if (waiting >= count) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error(`Never saw ${count} waiting sessions`);
    };
    const whileHolding = <T>(
      hold: (tx: Tx) => Promise<unknown>,
      during: () => Promise<T>,
      before: (tx: Tx) => Promise<unknown> = () => Promise.resolve(),
    ) =>
      prisma.$transaction(
        async (tx) => {
          await hold(tx);
          const result = await during();
          await before(tx);
          return result;
        },
        { timeout: 20_000 },
      );
    /** supertest sends only once it is awaited or given a `then`. */
    const start = (id: string, body: object) => edit(id, body).then((res) => res);

    it('AC13: the quote holds the task first: the edit waits, then is refused', async () => {
      const task = await makeTask();
      const { answer } = await whileHolding(
        (tx) => lock(tx, task.id),
        async () => {
          const answer = start(task.id, { extraNotes: 'Late' });
          await untilWaiting(1);
          return { answer };
        },
        (tx) => setQuote(tx, task.id),
      );
      const res = await answer;
      expect([res.status, res.body.message]).toEqual([409, HAS_QUOTE]);
      expect(await row(task.id)).toMatchObject({
        status: 'AWAITING_PAYMENT',
        extraNotes: 'Use simple English.',
      });
      expect(await audits(task.id)).toEqual([]);
    });

    it('AC13: the edit holds the task first: the quote waits and sees the new brief', async () => {
      const task = await makeTask();
      const { answer, quoted } = await whileHolding(
        // Stops the edit at its audit entry, when it has locked and changed the task.
        (tx) => tx.$executeRaw`LOCK TABLE audit_logs IN SHARE MODE`,
        async () => {
          const answer = start(task.id, { extraNotes: 'In time' });
          await untilWaiting(1);
          const quoted = quote(task.id);
          await untilWaiting(2);
          return { answer, quoted };
        },
      );
      expect((await answer).status).toBe(200);
      expect(await quoted).toBe('In time');
      expect(await row(task.id)).toMatchObject({
        status: 'AWAITING_PAYMENT',
        extraNotes: 'In time',
      });
    });

    it('AC13: started together, many times: an edit is quoted or refused, never lost', async () => {
      for (let i = 0; i < 30; i++) {
        const task = await makeTask();
        const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
        const [res, quoted] = await Promise.all([
          start(task.id, { extraNotes: 'New' }),
          wait(i % 10).then(() => quote(task.id)),
        ]);
        const saved = await row(task.id);
        expect(saved.status).toBe('AWAITING_PAYMENT');
        expect(saved.extraNotes).toBe(quoted); // the quote is based on what is saved
        expect([res.status, quoted]).toEqual(
          quoted === 'New' ? [200, 'New'] : [409, 'Use simple English.'],
        );
        expect(await audits(task.id)).toHaveLength(quoted === 'New' ? 1 : 0);
      }
    });

    it('an edit and a cancel: the edit is saved first or refused as closed', async () => {
      for (let i = 0; i < 15; i++) {
        const task = await makeTask();
        const [res, cancelled] = await Promise.all([
          start(task.id, { extraNotes: 'New' }),
          call('post', `/projects/${task.id}/cancel`)
            .send({})
            .then((r) => r),
        ]);
        expect(cancelled.status).toBe(200);
        const saved = await row(task.id);
        expect(saved.status).toBe('CANCELLED');
        if (res.status === 200) expect(saved.extraNotes).toBe('New');
        else {
          expect([res.status, res.body.message]).toEqual([409, CLOSED]);
          expect(saved.extraNotes).toBe('Use simple English.');
        }
      }
    });

    /** Sends the edits so that all of them wait for the same lock, in this order. */
    const queued = async (id: string, bodies: object[]) => {
      const { answers } = await whileHolding(
        (tx) => lock(tx, id),
        async () => {
          const answers: Promise<request.Response>[] = [];
          for (const body of bodies) {
            answers.push(start(id, body));
            await untilWaiting(answers.length);
          }
          return { answers };
        },
      );
      return Promise.all(answers);
    };

    it('AC14: edits of different fields, and of different answers, are all kept', async () => {
      const task = await makeTask();
      const results = await queued(task.id, [
        { extraNotes: 'From tab one', answers: { keywords: 'wind' } },
        { urgency: 'urgent', answers: { audience: 'Schools' } },
      ]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      expect(await row(task.id)).toMatchObject({
        extraNotes: 'From tab one',
        urgency: 'URGENT',
        categoryAnswers: { ...ANSWERS, keywords: 'wind', audience: 'Schools' },
      });
      expect(await audits(task.id)).toHaveLength(2);
    });

    it('AC14: for the same field the last edit wins', async () => {
      const task = await makeTask();
      const results = await queued(task.id, [{ extraNotes: 'First' }, { extraNotes: 'Second' }]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      expect((await row(task.id)).extraNotes).toBe('Second');
    });

    it('two edits that are right alone cannot make a wrong task together', async () => {
      const task = await makeTask({
        timing: 'NO_FIXED_DEADLINE',
        customDate: new Date('2099-01-01'),
      });
      const [first, second] = await queued(task.id, [{ timing: 'custom' }, { customDate: null }]);
      expect(first.status).toBe(200);
      expect([second.status, fieldsOf(second.body)]).toEqual([400, ['customDate']]);
      expect(await row(task.id)).toMatchObject({ timing: 'CUSTOM_DATE' });
    });

    it('two edits cannot go over the file limit together, or share one upload', async () => {
      const task = await makeTask();
      const seeded = (await seedFiles(task.id, Array(7).fill(1000))).map((f) => f.id);
      const [a, b] = [await upload('a.pdf'), await upload('b.pdf')];
      const results = await queued(task.id, [
        { fileIds: [...seeded, a] },
        { fileIds: [...seeded, b] },
      ]);
      // Each list is the full list, so the last one wins.
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      const ids = (await row(task.id)).attachments.map((f) => f.id);
      expect(ids.sort()).toEqual([...seeded, b].sort());

      const [one, two] = [await makeTask(), await makeTask()];
      const shared = await upload('shared.pdf');
      const both = await Promise.all([
        start(one.id, { fileIds: [shared] }),
        start(two.id, { fileIds: [shared] }),
      ]);
      expect(both.map((r) => r.status).sort()).toEqual([200, 400]);
    });
  });
});
