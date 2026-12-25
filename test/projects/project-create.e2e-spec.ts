/**
 * AD-14: create a task, through the real app (AppModule, global pipe, error filter and logging
 * as in main.ts) against a REAL Postgres and a temporary storage folder.
 * Runs only when TEST_DATABASE_URL points at a disposable, migrated database.
 */
import { ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { getStorageToken, ThrottlerStorageService } from '@nestjs/throttler';
import { Prisma, ProjectStatus, Role, User, UserStatus, WorkCategory } from '@prisma/client';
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
import { ProjectFilesService } from '../../src/modules/projects/project-files.service';
import {
  addDays,
  dayAsDate,
  endOfLocalDay,
  localDay,
} from '../../src/modules/task-drafts/task-deadline';
import { CategoryRule, TASK_CATEGORIES } from '../../src/modules/task-drafts/task-form.catalog';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;
const HOUR_MS = 60 * 60 * 1000;
const PDF = Buffer.from('%PDF-1.7\nthe brief');
const NOT_VALID = 'Some fields are not valid';
const NOT_AGREED = 'Please agree to the Terms of Service and Refund Policy';
const FILE_NOT_USABLE =
  'every file must be one you uploaded that is not on a task yet; please upload the file again';
const SECRET = 'zebra-secret';
const FORM = {
  category: 'writing',
  description: `Write a blog about solar panels for homes. It is about ${SECRET}.`,
  answers: { writingKind: 'Blog or article', audience: 'Home owners', tone: 'Conversational' },
  agreement: { accepted: true, termsVersion: 'tos-2026-12', refundPolicyVersion: 'refund-2026-12' },
};
const unique = () => randomBytes(5).toString('hex');

/** An answer to every question of the category. */
const allAnswers = (rule: CategoryRule) =>
  Object.fromEntries(
    rule.questions.map((q) => [
      q.key,
      {
        oneOf: () => q.options![0],
        anyOf: () => [...q.options!].slice(0, 2),
        text: () => `  About ${q.key}  `,
        number: () => '1200',
        link: () => 'https://example.com/a',
      }[q.kind](),
    ]),
  );

d('create a task (AD-14, e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let storageRoot: string;
  const madeUsers: string[] = [];
  const logged: string[] = [];

  const server = () => app.getHttpServer();
  const auth = (user: User) =>
    `Bearer ${app
      .get(JwtService)
      .sign(
        { sub: user.id, email: user.email, role: user.role },
        { secret: process.env.JWT_SECRET, expiresIn: 3600 },
      )}`;
  const makeUser = async (role: Role = Role.CLIENT, over: Partial<Prisma.UserCreateInput> = {}) => {
    const user = await prisma.user.create({
      data: { email: `ad14-${role.toLowerCase()}-${unique()}@test.dev`, role, ...over },
    });
    madeUsers.push(user.id);
    return user;
  };
  const create = (user: User, body: object = FORM, key?: string) => {
    const req = request(server()).post('/api/v1/projects').set('Authorization', auth(user));
    return (key === undefined ? req : req.set('Idempotency-Key', key)).send(body);
  };
  const upload = async (user: User, name = 'brief.pdf') =>
    (
      await request(server())
        .post('/api/v1/projects/files')
        .set('Authorization', auth(user))
        .attach('file', PDF, name)
        .expect(201)
    ).body as { id: string };
  const seedUploads = async (clientId: string, sizes: number[]) => {
    const data = sizes.map((sizeBytes) => ({
      id: randomUUID(),
      clientId,
      fileName: 'seed.pdf',
      fileType: 'application/pdf',
      sizeBytes,
      storageKey: `task-files/${clientId}/${randomUUID()}.pdf`,
    }));
    await prisma.taskUpload.createMany({ data });
    return data.map((row) => row.id);
  };
  const row = (id: string) => prisma.project.findUniqueOrThrow({ where: { id } });
  /** What a client has. Chat adds a "New message" notification of its own, not counted here. */
  const saved = async (clientId: string) => ({
    tasks: await prisma.project.count({ where: { clientId } }),
    keys: await prisma.taskRequestKey.count({ where: { clientId } }),
    files: await prisma.projectAttachment.count({ where: { uploadedBy: clientId } }),
    used: await prisma.taskUpload.count({ where: { clientId, attachedAt: { not: null } } }),
    notifications: await prisma.notification.count({
      where: { userId: clientId, category: 'work' },
    }),
  });
  const NOTHING = { tasks: 0, keys: 0, files: 0, used: 0, notifications: 0 };
  const seedTasks = (clientId: string, ages: number[], status?: ProjectStatus) =>
    prisma.project.createMany({
      data: ages.map((age) => ({
        projectCode: `AX-${randomBytes(4).toString('hex').toUpperCase()}`,
        clientId,
        title: 'Earlier task',
        category: WorkCategory.OTHER,
        outcomeDescription: 'Earlier',
        status: status ?? ProjectStatus.AWAITING_QUOTE,
        createdAt: new Date(Date.now() - age),
      })),
    });
  const fields = (res: request.Response) =>
    (res.body.errors as { field: string }[]).map((e) => e.field).sort();

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.THROTTLE_LIMIT = '100000';
    storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ad14-storage-'));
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
  }, 60_000);

  beforeEach(() => {
    logged.length = 0;
    const store = app.get<ThrottlerStorageService>(getStorageToken());
    store.storage.clear();
    (store as unknown as { hitExpirations: Map<string, unknown> }).hitExpirations.clear();
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (madeUsers.length > 0) {
      await prisma.project.deleteMany({ where: { clientId: { in: madeUsers } } });
      await prisma.taskDraft.deleteMany({ where: { clientId: { in: madeUsers } } });
      await prisma.user.deleteMany({ where: { id: { in: madeUsers } } });
    }
    await app?.close();
    fs.rmSync(storageRoot, { recursive: true, force: true });
  });

  it('AC1: needs a sign-in, and refuses staff and doers', async () => {
    await request(server()).post('/api/v1/projects').send(FORM).expect(401);
    await create(await makeUser(Role.CLIENT, { status: UserStatus.SUSPENDED })).expect(401);
    for (const role of [Role.DOER, Role.SUPERVISOR, Role.QQD, Role.SUPPORT, Role.ADMIN]) {
      const user = await makeUser(role);
      const res = await create(user).expect(403);
      expect(res.body.message).toMatch(/^access denied/i);
      expect(await saved(user.id)).toEqual(NOTHING);
    }
    // Work spec 1.6: a founder passes every role check.
    await create(await makeUser(Role.FOUNDER)).expect(201);
  });

  it('AC2, AC19: a field the spec does not name, budgets and isDraft are refused by name', async () => {
    const client = await makeUser();
    const extra = {
      step: 4,
      budgetMin: 100,
      budgetType: 'FIXED',
      estimatedBudget: 5,
      isDraft: true,
      clientId: randomUUID(),
      status: 'IN_PROGRESS',
    };
    const res = await create(client, { ...FORM, ...extra }).expect(400);
    expect(res.body.message).toBe(NOT_VALID);
    expect(fields(res)).toEqual(Object.keys(extra).sort());
    const inner = await create(client, {
      ...FORM,
      answers: { ...FORM.answers, nope: 'x' },
      agreement: { ...FORM.agreement, ip: '1.1.1.1' },
    }).expect(400);
    expect(fields(inner)).toEqual(['agreement.ip', 'answers.nope']);
    expect(await saved(client.id)).toEqual(NOTHING);
  });

  it('AC3: optional fields may be missing or empty, required ones may not', async () => {
    const client = await makeUser();
    const least = await create(client).expect(201);
    const empty = await create(client, {
      ...FORM,
      answers: { ...FORM.answers, keywords: ' ', wordCount: null },
      extraNotes: '  ',
      timing: null,
      customDate: null,
      urgency: null,
      title: ' ',
      timeZone: null,
      fileIds: null,
    }).expect(201);
    for (const res of [least, empty]) {
      expect(await row(res.body.id)).toMatchObject({
        categoryAnswers: FORM.answers,
        extraNotes: null,
        timing: 'NO_FIXED_DEADLINE',
        customDate: null,
        urgency: 'STANDARD',
        deadlineAt: null,
        clientTimeZone: 'Asia/Kolkata',
      });
    }
    expect(fields(await create(client, []).expect(400))).toEqual(['body']);
    const nothing = await create(client, {}).expect(400);
    expect(fields(nothing)).toEqual(['agreement', 'category', 'description']);
    const odd = { toString: 1, valueOf: 1 }; // the wrong kind of value everywhere
    const wrong = await create(client, {
      category: odd,
      description: odd,
      answers: odd,
      extraNotes: odd,
      timing: odd,
      customDate: odd,
      urgency: odd,
      title: odd,
      timeZone: odd,
      fileIds: odd,
      agreement: odd,
    }).expect(400);
    expect(fields(wrong)).toEqual(
      expect.arrayContaining(['category', 'description', 'timing', 'title', 'urgency', 'fileIds']),
    );
    const long = await create(client, {
      ...FORM,
      description: 'x'.repeat(3001),
      extraNotes: 'x'.repeat(1001),
      agreement: { accepted: true, termsVersion: 'x'.repeat(51), refundPolicyVersion: 5 },
    }).expect(400);
    expect(fields(long)).toEqual([
      'agreement.refundPolicyVersion',
      'agreement.termsVersion',
      'description',
      'extraNotes',
    ]);
    // 30 characters for most categories, 50 for "Something Else".
    const text = 'x'.repeat(30);
    await create(client, { ...FORM, description: text }).expect(201);
    await create(client, {
      category: 'other',
      description: text,
      agreement: FORM.agreement,
    }).expect(400);
  });

  it('AC4, AC5: a draft and this request give the same task, each field in its own column', async () => {
    const timings = ['none', '2_3_days', '1_week', 'custom'];
    const customDate = new Date(Date.now() + 40 * 24 * HOUR_MS).toISOString().slice(0, 10);
    for (const [i, rule] of TASK_CATEGORIES.entries()) {
      const client = await makeUser();
      const timing = timings[i % timings.length];
      const form = {
        category: rule.slug,
        description: `  Please help with this ${rule.slug} work for my small family shop. Thanks!  `,
        answers: allAnswers(rule),
        extraNotes: '  Call it "Bakery".  ',
        timing,
        ...(timing === 'custom' && { customDate }),
        urgency: ['standard', 'express', 'urgent'][i % 3],
        agreement: FORM.agreement,
      };
      const timeZone = 'America/New_York';
      const headers = { Authorization: auth(client) };
      await request(server())
        .post('/api/v1/task-drafts')
        .set(headers)
        .send({ category: rule.slug });
      await request(server())
        .patch('/api/v1/task-drafts/current')
        .set(headers)
        .send(form)
        .expect(200);
      const fromDraft = await request(server())
        .post('/api/v1/task-drafts/current/submit')
        .set(headers)
        .send({ timeZone })
        .expect(201);
      const direct = await create(client, { ...form, timeZone }).expect(201);

      const [a, b] = [await row(fromDraft.body.id), await row(direct.body.id)];
      expect({
        ...b,
        id: a.id,
        projectCode: a.projectCode,
        createdAt: a.createdAt,
        updatedAt: a.updatedAt,
        termsAcceptedAt: a.termsAcceptedAt,
      }).toEqual(a);
      expect(b).toMatchObject({
        taskCategory: rule.category,
        outcomeDescription: form.description.trim(),
        extraNotes: 'Call it "Bakery".',
        customDate: timing === 'custom' ? new Date(`${customDate}T00:00:00Z`) : null,
        urgency: form.urgency.toUpperCase(),
        clientTimeZone: timeZone,
      });
      expect(Object.keys(b.categoryAnswers as object).sort()).toEqual(
        rule.questions.map((q) => q.key).sort(),
      );
    }
  }, 30_000);

  it('AC6, AC16: an upload goes on the task by its id; the answer equals GET and hides internals', async () => {
    const client = await makeUser();
    const files = [await upload(client, 'one.pdf'), await upload(client, 'दो.pdf')];
    expect(JSON.stringify(files)).not.toMatch(/url|http|task-files|storage/i);
    const fileIds = files.map((f) => f.id);
    const res = await create(client, { ...FORM, fileIds }).expect(201);
    expect(res.body.brief.attachments.map((f: { id: string }) => f.id)).toEqual(fileIds);
    expect(res.body.brief.attachments.map((f: { fileName: string }) => f.fileName)).toEqual([
      'one.pdf',
      'दो.pdf',
    ]);
    const opened = await request(server())
      .get(`/api/v1/projects/${res.body.id}`)
      .set('Authorization', auth(client))
      .expect(200);
    expect(res.body).toEqual({ ...opened.body, hasUnread: res.body.hasUnread });
    expect(res.body.allowedActions).toEqual(['edit', 'cancel']);
    expect(JSON.stringify(res.body)).not.toMatch(
      /margin|doer|supervisor|razorpay|storageKey|fileUrl|task-files|clientId/i,
    );
    expect(await saved(client.id)).toMatchObject({ files: 2, used: 2 });
  });

  it('AC7, AC9, AC10: agreement, status, code, and nothing invented', async () => {
    const client = await makeUser();
    const before = Date.now();
    const res = await create(client).expect(201);
    const task = await prisma.project.findUniqueOrThrow({
      where: { id: res.body.id },
      include: { phases: true, milestones: true },
    });
    expect(task).toMatchObject({
      clientId: client.id,
      termsVersion: 'tos-2026-12',
      refundPolicyVersion: 'refund-2026-12',
      status: 'AWAITING_QUOTE',
      progress: 0,
      supervisorId: null,
      budgetType: null,
      budgetMin: null,
      budgetMax: null,
      budgetFixed: null,
      estimatedBudget: null,
      paidAmount: 0,
      quoteAmountMinor: null,
      currentPhase: null,
      currentMilestone: null,
      phases: [],
      milestones: [],
    });
    expect(task.termsAcceptedAt!.getTime()).toBeGreaterThanOrEqual(before);
    expect(task.termsAcceptedAt!.getTime()).toBeLessThanOrEqual(Date.now());
    expect(res.body).toMatchObject({ status: 'awaiting_quote', quote: null });
    expect(res.body.code).toMatch(/^AX-[0-9A-F]{6}$/);
    expect((await create(client).expect(201)).body.code).not.toBe(res.body.code);
  });

  it('AC8: without the agreement, or not ticked, no task is created', async () => {
    const client = await makeUser();
    for (const agreement of [undefined, null, {}, { ...FORM.agreement, accepted: false }]) {
      const res = await create(client, { ...FORM, agreement }).expect(400);
      expect(res.body.message).toBe(NOT_AGREED);
      expect(res.body.errors).toContainEqual({ field: 'agreement', reason: NOT_AGREED });
    }
    for (const accepted of ['true', 1]) {
      const res = await create(client, { ...FORM, agreement: { accepted } }).expect(400);
      expect(fields(res)).toContain('agreement.accepted');
    }
    expect(await saved(client.id)).toEqual(NOTHING);
  });

  it('AC11: a sent title of 4 to 80 characters is used, otherwise one is made', async () => {
    const client = await makeUser();
    const title = async (value?: unknown) =>
      (await create(client, { ...FORM, title: value }).expect(201)).body.title;
    expect(await title('  Blog  ')).toBe('Blog');
    expect(await title('😀'.repeat(80))).toBe('😀'.repeat(80));
    expect(await title()).toBe('Write a blog about solar panels for homes.');
    for (const wrong of ['abc', 'x'.repeat(81), 5, ['Blog post']]) {
      const res = await create(client, { ...FORM, title: wrong }).expect(400);
      expect(fields(res)).toEqual(['title']);
    }
  });

  it('AC12: the deadline is counted in the time zone of the client', async () => {
    const customDate = new Date(Date.now() + 30 * 24 * HOUR_MS).toISOString().slice(0, 10);
    const [year, month, day] = customDate.split('-').map(Number);
    for (const [sent, zone] of [
      ['America/New_York', 'America/New_York'],
      ['Asia/Kolkata', resolved('Asia/Kolkata')],
      [undefined, 'Asia/Kolkata'],
      ['Mars/Olympus', 'Asia/Kolkata'],
      [42, 'Asia/Kolkata'],
    ] as const) {
      const client = await makeUser();
      for (const timing of ['none', '24h', '2_3_days', '1_week', 'custom']) {
        const body = {
          ...FORM,
          timing,
          timeZone: sent,
          ...(timing === 'custom' && { customDate }),
        };
        const res = await create(client, body).expect(201);
        const task = await row(res.body.id);
        const on = (days: number) => addDays(localDay(task.createdAt, zone), days);
        const expected = {
          none: null,
          '24h': new Date(task.createdAt.getTime() + 24 * HOUR_MS),
          '2_3_days': endOfLocalDay(on(3), zone),
          '1_week': endOfLocalDay(on(7), zone),
          custom: endOfLocalDay({ year, month, day }, zone),
        }[timing]!;
        expect(task.deadlineAt).toEqual(expected);
        expect(task.deadlineDate).toEqual(expected && dayAsDate(localDay(expected, zone)));
        expect(task.clientTimeZone).toBe(zone);
        expect(res.body.brief.deadlineUtc).toBe(expected?.toISOString() ?? null);
      }
    }
  }, 30_000);

  it('AC13: one notification, and the chat opens with "Task submitted"', async () => {
    const client = await makeUser();
    const { body } = await create(client, FORM, 'k').expect(201);
    await create(client, FORM, 'k').expect(200);
    const notifications = await prisma.notification.findMany({
      where: { userId: client.id, category: 'work' },
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      title: 'Work request received',
      projectId: body.id,
      projectTitle: body.title,
      isRead: false,
    });
    const messages = await prisma.message.findMany({ where: { projectId: body.id } });
    expect(messages).toHaveLength(1);
    expect(JSON.stringify(messages[0])).toContain('Task submitted');
  });

  it('AC14: a file that cannot be added leaves nothing behind', async () => {
    const [client, other] = [await makeUser(), await makeUser()];
    const mine = (await upload(client)).id;
    const theirs = (await upload(other)).id;
    const used = (await upload(client)).id;
    await create(client, { ...FORM, fileIds: [used] }).expect(201);
    const before = await saved(client.id);
    const cases: [unknown, string][] = [
      [[mine, theirs], FILE_NOT_USABLE],
      [[mine, used], FILE_NOT_USABLE],
      [[mine, randomUUID()], FILE_NOT_USABLE],
      [[mine, 'https://example.com/a.pdf'], FILE_NOT_USABLE],
      ['not a list', FILE_NOT_USABLE],
      [await seedUploads(client.id, Array(9).fill(1)), 'a task can hold at most 8 files'],
      [
        await seedUploads(client.id, Array(5).fill(25 * 1024 * 1024)),
        'the files on a task can be at most 100 MB together',
      ],
    ];
    for (const [fileIds, reason] of cases) {
      const only = await create(client, { ...FORM, fileIds }, 'files').expect(400);
      expect(only.body).toMatchObject({
        message: NOT_VALID,
        errors: [{ field: 'fileIds', reason }],
      });
      // AC17: named together with the other wrong fields.
      const both = await create(client, { ...FORM, urgency: 'soon', fileIds }, 'files').expect(400);
      expect(fields(both)).toEqual(['fileIds', 'urgency']);
      expect(both.body.errors).toContainEqual({ field: 'fileIds', reason });
    }
    expect(await saved(client.id)).toEqual(before);
    // The same key and the good file still work.
    await create(client, { ...FORM, fileIds: [mine] }, 'files').expect(201);
  });

  it('AC14: when a later step fails, everything is undone and the answer and logs hold no form text', async () => {
    const client = await makeUser();
    const fileIds = [(await upload(client)).id];
    const limits = jest.spyOn(app.get(ProjectFilesService), 'checkTaskLimits');
    // The step after the files, then the key, which the broken transaction refuses.
    limits.mockRejectedValueOnce(new Error(`Failing row contains (${FORM.description})`));
    limits.mockImplementationOnce(async (tx) => {
      await tx.$executeRaw`SELECT 1 / 0`.catch(() => undefined);
    });
    for (let i = 0; i < 2; i++) {
      const res = await create(client, { ...FORM, fileIds }, 'later').expect(500);
      expect(res.body.message).toBe('could not create the task, please try again');
      expect(JSON.stringify(res.body)).not.toContain(SECRET);
      expect(await saved(client.id)).toEqual(NOTHING);
    }
    expect(limits).toHaveBeenCalledTimes(2);
    await create(client, { ...FORM, fileIds }, 'later').expect(201);
    const lines = logged.join('\n');
    expect(lines).toContain('\\"action\\":\\"create\\"');
    for (const text of [SECRET, 'Home owners', 'solar', 'brief.pdf']) {
      expect(lines).not.toContain(text);
    }
  });

  it('AC14: two tasks with the same file at the same moment: one gets it', async () => {
    const client = await makeUser();
    const fileIds = [(await upload(client)).id];
    const results = await Promise.all([1, 2, 3].map(() => create(client, { ...FORM, fileIds })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 400, 400]);
    expect(await saved(client.id)).toMatchObject({ tasks: 1, files: 1 });
  });

  it('AC15: the same key at the same moment creates one task, and every answer shows it', async () => {
    const client = await makeUser();
    const fileIds = [(await upload(client)).id];
    const results = await Promise.all(
      Array.from({ length: 12 }, () => create(client, { ...FORM, fileIds }, 'same')),
    );
    expect(results.map((r) => r.status).sort()).toEqual([...Array(11).fill(200), 201]);
    expect(new Set(results.map((r) => r.body.id)).size).toBe(1);
    expect(results[0].body.brief.attachments).toHaveLength(1);
    expect(await saved(client.id)).toEqual({
      tasks: 1,
      keys: 1,
      files: 1,
      used: 1,
      notifications: 1,
    });
    expect(await prisma.message.count({ where: { projectId: results[0].body.id } })).toBe(1);
  });

  it('AC15: a repeat shows the first task whatever the body; other clients and keys are separate', async () => {
    const [client, other] = [await makeUser(), await makeUser()];
    const first = await create(client, FORM, 'k1').expect(201);
    for (const body of [{ ...FORM, title: 'Another title' }, { ...FORM, category: 'nope' }, {}]) {
      const again = await create(client, body, 'k1').expect(200);
      expect(again.body.id).toBe(first.body.id);
      expect(again.body.title).toBe(first.body.title);
    }
    for (const [user, key] of [
      [other, 'k1'],
      [client, 'K1'],
      [client, undefined],
      [client, undefined],
    ] as const) {
      expect((await create(user, FORM, key).expect(201)).body.id).not.toBe(first.body.id);
    }
    expect((await saved(client.id)).tasks).toBe(4);
  });

  it('AC15: a key works again after 24 hours, also twice at the same moment', async () => {
    const client = await makeUser();
    const first = await create(client, FORM, 'daily').expect(201);
    const age = (ms: number) =>
      prisma.taskRequestKey.updateMany({
        where: { clientId: client.id },
        data: { createdAt: new Date(Date.now() - ms) },
      });
    await age(24 * HOUR_MS - 60_000);
    expect((await create(client, FORM, 'daily').expect(200)).body.id).toBe(first.body.id);
    await age(24 * HOUR_MS + 1000);
    const results = await Promise.all([1, 2, 3].map(() => create(client, FORM, 'daily')));
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    const ids = new Set(results.map((r) => r.body.id));
    expect(ids.size).toBe(1);
    expect(ids).not.toContain(first.body.id);
    expect(await saved(client.id)).toMatchObject({ tasks: 2, keys: 1 });
  });

  it('AC15: a key has 1 to 200 characters', async () => {
    const client = await makeUser();
    await create(client, FORM, 'k'.repeat(200)).expect(201);
    for (const key of ['k'.repeat(201), '']) {
      const res = await create(client, { ...FORM, urgency: 'soon' }, key).expect(400);
      expect(fields(res)).toEqual(['Idempotency-Key', 'urgency']);
    }
    expect((await saved(client.id)).tasks).toBe(1);
  });

  it('AC17: one answer names every wrong field once, and nothing is saved', async () => {
    const client = await makeUser();
    const res = await create(client, {
      category: 'writing',
      description: 'too short',
      answers: { writingKind: 'Poem', tone: 'Formal', wordCount: 'many' },
      extraNotes: 5,
      timing: 'custom',
      urgency: 'soon',
      title: 'abc',
      budgetMin: 1,
    }).expect(400);
    expect(res.body.message).toBe(NOT_VALID);
    expect(fields(res)).toEqual([
      'agreement',
      'answers.audience',
      'answers.wordCount',
      'answers.writingKind',
      'budgetMin',
      'customDate',
      'description',
      'extraNotes',
      'title',
      'urgency',
    ]);
    expect(await saved(client.id)).toEqual(NOTHING);
  });

  it('AC18: a blank description, an unknown category, 31 February and a past date are refused', async () => {
    const client = await makeUser();
    const twoDaysAgo = new Date(Date.now() - 48 * HOUR_MS).toISOString().slice(0, 10);
    for (const [change, field] of [
      [{ description: ' '.repeat(40) }, 'description'],
      [{ description: '\0'.repeat(40) }, 'description'],
      [{ category: 'cooking' }, 'category'],
      [{ timing: 'custom', customDate: '2027-02-31' }, 'customDate'],
      [{ timing: 'custom', customDate: twoDaysAgo }, 'customDate'],
    ] as const) {
      expect(fields(await create(client, { ...FORM, ...change }).expect(400))).toEqual([field]);
    }
    expect(await saved(client.id)).toEqual(NOTHING);
  });

  it('characters the database cannot hold, and the last possible date, do not fail in any time zone', async () => {
    const client = await makeUser();
    const res = await create(client, {
      ...FORM,
      title: 'Blog\0 post',
      extraNotes: 'half \ud83d emoji',
      answers: { ...FORM.answers, audience: 'Home\0 owners' },
      timing: 'custom',
      customDate: '9999-12-30',
      timeZone: 'Etc/GMT+12',
    }).expect(201);
    expect(res.body.title).toBe('Blog post');
    expect(res.body.brief.extraNotes).toBe('half \ufffd emoji');

    const change = { timing: 'custom', customDate: '9999-12-31', timeZone: 'America/New_York' };
    const refused = await create(client, { ...FORM, ...change }).expect(400);
    expect(refused.body.errors).toEqual([
      { field: 'customDate', reason: 'is too far in the future' },
    ]);
  });

  it('an empty value means none, and spaces around a choice are ignored, as in an edit (7.5)', async () => {
    const client = await makeUser();
    const empty = { timing: '', customDate: '', urgency: ' ', fileIds: '' };
    const none = await create(client, { ...FORM, ...empty }).expect(201);
    expect(none.body.brief).toMatchObject({ timing: 'none', customDate: null, attachments: [] });
    expect(none.body.brief.urgency).toBe('STANDARD');

    const padded = { timing: ' custom ', customDate: ' 2099-06-02 ', urgency: ' urgent ' };
    const res = await create(client, { ...FORM, ...padded }).expect(201);
    expect(res.body.brief).toMatchObject({
      timing: 'custom',
      customDate: '2099-06-02',
      urgency: 'URGENT',
    });
  });

  it('AC20: the 21st task in an hour gives 429, also at the same moment; a known key still answers', async () => {
    const client = await makeUser();
    const first = await create(client, FORM, 'first').expect(201);
    await seedTasks(client.id, Array(30).fill(HOUR_MS + 60_000)); // over an hour old
    await seedTasks(client.id, Array(30).fill(0), ProjectStatus.DRAFT); // not tasks
    const results = await Promise.all(Array.from({ length: 25 }, () => create(client)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(19);
    const refused = results.filter((r) => r.status === 429);
    expect(refused).toHaveLength(6);
    expect(refused[0].body.message).toBe('too many requests');
    expect(Number(refused[0].headers['retry-after'])).toBeGreaterThan(3500);
    expect(Number(refused[0].headers['retry-after'])).toBeLessThanOrEqual(3600);
    expect((await saved(client.id)).tasks).toBe(20 + 60);

    const again = await create(client, FORM, 'first').expect(200);
    expect(again.body.id).toBe(first.body.id);
    await create(client, FORM, 'new').expect(429);
    await create(await makeUser()).expect(201); // the limit is for each client
    // An hour after the oldest one there is room again.
    await prisma.project.update({
      where: { id: first.body.id },
      data: { createdAt: new Date(Date.now() - HOUR_MS - 1000) },
    });
    await create(client, FORM, 'new').expect(201);
    await create(client).expect(429);
  }, 30_000);

  it('AC21: a failing notification and chat do not stop the task', async () => {
    const client = await makeUser();
    jest
      .spyOn(prisma.notification, 'create')
      .mockRejectedValue(new Error(FORM.description) as never);
    const chat = jest
      .spyOn(app.get(ChatLifecycleService), 'onProjectEvent')
      .mockRejectedValue(new Error(FORM.description));
    const res = await create(client).expect(201);
    expect(chat).toHaveBeenCalledWith(res.body.id, 'task_submitted', {
      eventId: `task_submitted:${res.body.id}`,
    });
    expect(await saved(client.id)).toMatchObject({ tasks: 1, notifications: 0 });
    expect(logged.join('\n')).not.toContain(SECRET);
  });
});

function resolved(timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone;
}
