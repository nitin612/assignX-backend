/**
 * AD-7: turning a task draft into a task, through the real app (AppModule, global pipe and
 * error filter as in main.ts) against a REAL Postgres and a temporary storage folder.
 * The visitor flow uses the existing auth endpoints: request-code, verify-code, register.
 * Runs only when TEST_DATABASE_URL points at a disposable, migrated database.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { getStorageToken, ThrottlerStorageService } from '@nestjs/throttler';
import { Role, TaskTiming } from '@prisma/client';
import cookieParser from 'cookie-parser';
import { createHmac, randomBytes } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import request from 'supertest';
import { GlobalExceptionFilter } from '../../src/common/filters/global-exception.filter';
import { PrismaService } from '../../src/database/prisma/prisma.service';
import { ChatService } from '../../src/modules/chat/chat.service';
import { taskDeadline } from '../../src/modules/task-drafts/task-deadline';
import { TaskSubmissionService } from '../../src/modules/task-drafts/task-submission.service';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;
const CODE = '482913';
const PDF = Buffer.from('%PDF-1.7\nthe brief');
const EXPERT_EMAIL_MESSAGE =
  'This email is already registered on our expert platform. Please use a different email, or contact support if you think this is a mistake.';
const DAY_MS = 24 * 60 * 60 * 1000;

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

function clearThrottle(app: INestApplication) {
  const store = app.get<ThrottlerStorageService>(getStorageToken());
  store.storage.clear();
  (store as unknown as { hitExpirations: Map<string, unknown> }).hitExpirations.clear();
}

const unique = () => randomBytes(5).toString('hex');
let phoneCounter = 0;
const newPhone = () =>
  `+9197${String(Date.now()).slice(-6)}${String(phoneCounter++ % 100).padStart(2, '0')}`;

/** Every field of the contact step: these belong on the account, never on the draft (7.3). */
const contactForm = (email: string, over: Record<string, unknown> = {}) => ({
  email,
  fullName: 'Asha Verma',
  phoneE164: newPhone(),
  dateOfBirth: '1996-05-10',
  segment: 'BUSINESS',
  businessName: 'Verma Bakes',
  acquisitionSource: 'Instagram',
  notOnWhatsapp: true,
  ...over,
});

/** A complete Writing & Content draft, as the form sends it (sections 4 and 5). */
const COMPLETE = {
  category: 'writing',
  description:
    'Write a 1,500 word blog post about solar panels for homes. It is for first-time buyers in Punjab.',
  answers: { writingKind: 'Blog or article', audience: 'Home owners', tone: 'Conversational' },
  extraNotes: 'Use simple English.',
  timing: '2_3_days',
  urgency: 'standard',
  agreement: { accepted: true, termsVersion: 'tos-2026-12', refundPolicyVersion: 'refund-2026-12' },
};

d('submit a task draft (AD-7, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let storageRoot: string;

  const server = () => app.getHttpServer();
  const post = (p: string, body: object, auth?: string, cookie?: string) => {
    const req = request(server()).post(`/api/v1${p}`);
    if (auth) req.set('Authorization', auth);
    if (cookie) req.set('Cookie', cookie);
    return req.send(body);
  };
  const submit = (auth?: string, cookie?: string) =>
    post('/task-drafts/current/submit', {}, auth, cookie);
  const signToken = async (user: { id: string; email: string; role: Role }) =>
    `Bearer ${await app
      .get(JwtService)
      .signAsync(
        { sub: user.id, email: user.email, role: user.role },
        { secret: process.env.JWT_SECRET },
      )}`;

  /** A visitor fills the whole form as a guest, with one file, through the real draft API. */
  async function guestWithCompleteDraft(over: Record<string, unknown> = {}) {
    const started = await post('/task-drafts', { category: 'writing' }).expect(201);
    const setCookie = ([] as string[]).concat(started.headers['set-cookie'] ?? []);
    const cookie = setCookie.find((c) => c.startsWith('ax_draft='))!.split(';')[0];
    await request(server())
      .patch('/api/v1/task-drafts/current')
      .set('Cookie', cookie)
      .send({ ...COMPLETE, ...over })
      .expect(200);
    await request(server())
      .post('/api/v1/task-drafts/current/files')
      .set('Cookie', cookie)
      .attach('file', PDF, 'brief.pdf')
      .expect(201);
    return { draftId: started.body.id as string, cookie };
  }

  /** Steps 1 and 2 of the contact step: send the code, then confirm it. */
  async function confirmCode(email: string) {
    await post('/auth/request-code', { email, purpose: 'LOGIN' }).expect(200);
    const verified = await post('/auth/verify-code', {
      email,
      code: CODE,
      purpose: 'LOGIN',
    }).expect(200);
    return verified.body as { userExists: boolean; accessToken?: string };
  }

  async function makeUser(role: Role, over: Record<string, unknown> = {}) {
    return prisma.user.create({
      data: { email: `ad7-${role.toLowerCase()}-${unique()}@test.dev`, role, ...over },
    });
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.AUTH_DEV_STATIC_OTP = CODE;
    storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ad7-storage-'));
    process.env.CHAT_STORAGE_DIR = storageRoot;
    app = await buildApp();
    prisma = app.get(PrismaService);
  });
  beforeEach(() => clearThrottle(app));
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    fs.rmSync(storageRoot, { recursive: true, force: true });
    await app?.close();
  });

  it('AC1-AC3, AC5, AC8-AC14, AC16: a visitor fills the form, confirms a code, signs up and submits', async () => {
    const { draftId, cookie } = await guestWithCompleteDraft();

    // AC2 (1.3): a guest can't submit, and the draft is unchanged.
    const before = await prisma.taskDraft.findUniqueOrThrow({ where: { id: draftId } });
    const guest = await submit(undefined, cookie).expect(401);
    expect(guest.body.message).toBe('not signed in');
    expect(await prisma.taskDraft.findUniqueOrThrow({ where: { id: draftId } })).toEqual(before);

    // AC3 (7.1): details -> 6-digit code -> confirm -> account created -> submit.
    const email = `ad7-new-${unique()}@example.com`;
    const form = contactForm(email);
    expect(await confirmCode(email)).toMatchObject({ userExists: false });
    const registered = await post('/auth/register', form).expect(201);
    const auth = `Bearer ${registered.body.accessToken}`;
    const submittedAt = new Date();
    const res = await submit(auth, cookie).expect(201);
    const userId = registered.body.user.id as string;

    // AC14 (7.12): the task's own fields, nothing about supervisor, cost or margin.
    expect(res.body).toEqual({
      id: expect.any(String),
      projectCode: expect.stringMatching(/^AX-[0-9A-F]{6}$/),
      title: 'Write a 1,500 word blog post about solar panels for homes.',
      status: 'AWAITING_QUOTE',
      category: 'writing',
      description: COMPLETE.description,
      answers: COMPLETE.answers,
      extraNotes: 'Use simple English.',
      files: [
        {
          id: expect.any(String),
          name: 'brief.pdf',
          type: 'application/pdf',
          sizeBytes: PDF.length,
        },
      ],
      timing: '2_3_days',
      customDate: null,
      // AD-9: no time zone sent, so India time (7.22).
      deadline: taskDeadline(TaskTiming.TWO_TO_THREE_DAYS, null, 'Asia/Kolkata', submittedAt)!
        .date.toISOString()
        .slice(0, 10),
      deadlineAt: taskDeadline(
        TaskTiming.TWO_TO_THREE_DAYS,
        null,
        'Asia/Kolkata',
        submittedAt,
      )!.at.toISOString(),
      clientTimeZone: 'Asia/Kolkata',
      urgency: 'standard',
      agreement: {
        acceptedAt: expect.any(String),
        termsVersion: 'tos-2026-12',
        refundPolicyVersion: 'refund-2026-12',
      },
      createdAt: expect.any(String),
    });
    const text = JSON.stringify(res.body);
    for (const word of ['supervisor', 'budget', 'price', 'margin', 'cost', 'doer']) {
      expect(text.toLowerCase()).not.toContain(word);
    }

    // AC8, AC9, AC12 (7.6, 7.7, 7.10): one task owned by the client, every field in its own column.
    const tasks = await prisma.project.findMany({
      where: { clientId: userId },
      include: { attachments: true, milestones: true, phases: true },
    });
    expect(tasks).toHaveLength(1);
    const task = tasks[0];
    expect(task).toMatchObject({
      id: res.body.id,
      status: 'AWAITING_QUOTE',
      category: 'CONTENT_WRITING',
      taskCategory: 'WRITING_CONTENT',
      outcomeDescription: COMPLETE.description,
      categoryAnswers: COMPLETE.answers,
      extraNotes: 'Use simple English.',
      timing: 'TWO_TO_THREE_DAYS',
      timelineType: 'DEADLINE',
      urgency: 'STANDARD',
      termsVersion: 'tos-2026-12',
      refundPolicyVersion: 'refund-2026-12',
      progress: 0,
      supervisorId: null,
      budgetType: null,
      estimatedBudget: null,
      currentPhase: null,
      currentMilestone: null,
      milestones: [],
      phases: [],
    });
    expect(task.termsAcceptedAt).toEqual(before.termsAcceptedAt);
    // The file now belongs to the task, still at the same place in storage.
    const draftFile = await prisma.taskDraftFile.findFirstOrThrow({ where: { draftId } });
    expect(task.attachments).toEqual([
      expect.objectContaining({
        kind: 'BRIEF',
        storageKey: draftFile.storageKey,
        draftFileId: draftFile.id,
        fileName: 'brief.pdf',
        fileSize: PDF.length,
      }),
    ]);
    expect(fs.existsSync(path.join(storageRoot, draftFile.storageKey))).toBe(true);

    // The draft is finished, its key no longer opens it, and the cookie is cleared.
    const after = await prisma.taskDraft.findUniqueOrThrow({ where: { id: draftId } });
    expect(after).toMatchObject({ clientId: userId, submittedProjectId: task.id, keyHash: null });
    expect(after.submittedAt).not.toBeNull();
    expect(([] as string[]).concat(res.headers['set-cookie'] ?? []).join(';')).toMatch(
      /ax_draft=;/,
    );

    // AC5 (7.3): no contact detail is stored on the draft.
    const stored = JSON.stringify(after);
    for (const value of [
      form.email,
      form.fullName,
      form.phoneE164,
      form.businessName,
      form.acquisitionSource,
      '1996-05-10',
    ]) {
      expect(stored).not.toContain(value);
    }

    // AC13 (7.11): the notification and the chat line.
    expect(
      await prisma.notification.findMany({ where: { projectId: task.id, category: 'work' } }),
    ).toEqual([
      expect.objectContaining({
        userId,
        category: 'work',
        title: 'Work Request Received',
        isRead: false,
      }),
    ]);
    expect(await prisma.message.findMany({ where: { projectId: task.id } })).toEqual([
      expect.objectContaining({
        systemEvent: 'task_submitted',
        body: 'Task submitted',
        channel: 'CLIENT',
      }),
    ]);

    // AC18 (7.16): sending it again returns the same task with 200, and nothing new is made.
    const again = await submit(auth, cookie).expect(200);
    expect(again.body.id).toBe(task.id);
    expect(await prisma.project.count({ where: { clientId: userId } })).toBe(1);
    expect(
      await prisma.notification.count({ where: { projectId: task.id, category: 'work' } }),
    ).toBe(1);

    // AC16 (7.14): no unfinished draft, and a new one can be started.
    const current = await request(server())
      .get('/api/v1/task-drafts/current')
      .set('Authorization', auth)
      .expect(200);
    expect(current.body).toEqual({ draft: null });
    await post('/task-drafts', { category: 'writing' }, auth).expect(201);
  });

  it('AC4 (7.2): an email that already has a client account signs in to it, with no new account', async () => {
    const existing = await makeUser(Role.CLIENT);
    const { draftId, cookie } = await guestWithCompleteDraft();
    const users = await prisma.user.count();
    const verified = await confirmCode(existing.email);
    expect(verified.userExists).toBe(true);
    const res = await submit(`Bearer ${verified.accessToken}`, cookie).expect(201);
    expect(await prisma.user.count()).toBe(users);
    const task = await prisma.project.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(task.clientId).toBe(existing.id);
    expect(await prisma.taskDraft.findUniqueOrThrow({ where: { id: draftId } })).toMatchObject({
      clientId: existing.id,
      submittedProjectId: task.id,
    });
  });

  it('AC6 (7.4): a signed-in client submits a draft from Review with no contact details and no code', async () => {
    const user = await makeUser(Role.CLIENT);
    const auth = await signToken(user);
    await post('/task-drafts', { category: 'writing' }, auth).expect(201);
    await request(server())
      .patch('/api/v1/task-drafts/current')
      .set('Authorization', auth)
      .send(COMPLETE)
      .expect(200);
    const res = await submit(auth).expect(201);
    expect(res.body).toMatchObject({ status: 'AWAITING_QUOTE', files: [] });
  });

  it('AC7, AC17 (7.5, 7.15): a draft with missing or wrong fields gives every field, and nothing is saved', async () => {
    const user = await makeUser(Role.CLIENT);
    const auth = await signToken(user);
    const draft = await prisma.taskDraft.create({
      data: {
        clientId: user.id,
        category: 'WRITING_CONTENT',
        description: 'Too short',
        answers: { tone: 'Loud' },
      },
    });
    const res = await submit(auth).expect(400);
    const fields = (res.body.errors as { field: string }[]).map((e) => e.field).sort();
    expect(fields).toEqual(
      expect.arrayContaining([
        'agreement',
        'answers.audience',
        'answers.tone',
        'answers.writingKind',
        'description',
      ]),
    );
    expect(await prisma.project.count({ where: { clientId: user.id } })).toBe(0);
    expect(await prisma.taskDraft.findUniqueOrThrow({ where: { id: draft.id } })).toEqual(draft);
  });

  it('AC18 (7.16): five submits at the same moment create one task, and all of them return it', async () => {
    const { cookie } = await guestWithCompleteDraft();
    const email = `ad7-race-${unique()}@example.com`;
    await confirmCode(email);
    const registered = await post('/auth/register', contactForm(email)).expect(201);
    const auth = `Bearer ${registered.body.accessToken}`;
    const results = await Promise.all(Array.from({ length: 5 }, () => submit(auth, cookie)));
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 200, 200, 201]);
    expect(new Set(results.map((r) => r.body.id)).size).toBe(1);
    expect(await prisma.project.count({ where: { clientId: registered.body.user.id } })).toBe(1);
    expect(
      await prisma.notification.count({
        where: { projectId: results[0].body.id, category: 'work' },
      }),
    ).toBe(1);
  });

  it('AC19 (7.17): if creating the task fails after sign-up, the draft and account stay, and submit works again with no new code', async () => {
    const { draftId, cookie } = await guestWithCompleteDraft();
    const email = `ad7-retry-${unique()}@example.com`;
    await confirmCode(email);
    const registered = await post('/auth/register', contactForm(email)).expect(201);
    const auth = `Bearer ${registered.body.accessToken}`;

    // The task row is written, then the next step fails: everything must be rolled back.
    const service = app.get(TaskSubmissionService) as unknown as Record<
      string,
      (...a: unknown[]) => Promise<string>
    >;
    const real = service.createTask.bind(service);
    jest.spyOn(service, 'createTask').mockImplementationOnce(async (...args) => {
      await real(...args);
      throw new Error('database went away');
    });
    const failed = await submit(auth, cookie).expect(500);
    expect(failed.body.message).toBe('could not submit the task, please try again');
    expect(await prisma.project.count({ where: { clientId: registered.body.user.id } })).toBe(0);
    expect(await prisma.user.findUnique({ where: { email } })).not.toBeNull();
    expect(await prisma.taskDraft.findUniqueOrThrow({ where: { id: draftId } })).toMatchObject({
      clientId: registered.body.user.id,
      submittedAt: null,
    });
    expect(
      await prisma.projectAttachment.count({
        where: { draftFileId: { not: null }, project: { clientId: registered.body.user.id } },
      }),
    ).toBe(0);

    const retried = await submit(auth, cookie).expect(201);
    expect(retried.body.files).toHaveLength(1);
  });

  it('AC20 (7.18): a doer or staff email gets the expert platform message, and the draft stays', async () => {
    for (const role of [Role.DOER, Role.SUPERVISOR, Role.ADMIN]) {
      clearThrottle(app);
      const expert = await makeUser(role);
      const { draftId, cookie } = await guestWithCompleteDraft();
      const projects = await prisma.project.count();

      // Signing up with it is refused by the existing sign-up check...
      await confirmCode(expert.email);
      const reg = await post('/auth/register', contactForm(expert.email)).expect(400);
      expect(JSON.stringify(reg.body)).toContain(EXPERT_EMAIL_MESSAGE);
      // ...and the sign-in verify-code gives cannot submit a client task.
      const verified = await confirmCode(expert.email);
      const res = await submit(`Bearer ${verified.accessToken}`, cookie).expect(403);
      expect(res.body.message).toBe(EXPERT_EMAIL_MESSAGE);

      expect(await prisma.project.count()).toBe(projects);
      expect(await prisma.taskDraft.findUniqueOrThrow({ where: { id: draftId } })).toMatchObject({
        clientId: null,
        submittedAt: null,
      });
    }
  });

  it("AC20 (7.18, jaspreet's decision): a doer's phone gets auth's own phone message, and nothing is created", async () => {
    const phoneE164 = newPhone();
    await makeUser(Role.DOER, { phoneE164 });
    const { draftId } = await guestWithCompleteDraft();
    const email = `ad7-phone-${unique()}@example.com`;
    await confirmCode(email);
    const reg = await post('/auth/register', contactForm(email, { phoneE164 })).expect(400);
    expect(JSON.stringify(reg.body)).toContain(
      'This phone number is already registered on our platform.',
    );
    expect(await prisma.user.findUnique({ where: { email } })).toBeNull();
    expect(await prisma.taskDraft.findUniqueOrThrow({ where: { id: draftId } })).toMatchObject({
      submittedAt: null,
    });
  });

  it('AC21 (7.19): under 18 gets the age message, no account or task is made, and the draft stays', async () => {
    const { draftId } = await guestWithCompleteDraft();
    const email = `ad7-young-${unique()}@example.com`;
    await confirmCode(email);
    const dateOfBirth = `${new Date().getFullYear() - 16}-01-01`;
    const reg = await post('/auth/register', contactForm(email, { dateOfBirth })).expect(400);
    expect(JSON.stringify(reg.body)).toContain('You must be 18 or over to use AssignX.');
    expect(await prisma.user.findUnique({ where: { email } })).toBeNull();
    expect(await prisma.taskDraft.findUniqueOrThrow({ where: { id: draftId } })).toMatchObject({
      clientId: null,
      submittedAt: null,
    });
  });

  it('AC22 (7.20): if the notification and the chat line fail, the task is still created', async () => {
    const user = await makeUser(Role.CLIENT);
    const auth = await signToken(user);
    await post('/task-drafts', { category: 'writing' }, auth).expect(201);
    await request(server())
      .patch('/api/v1/task-drafts/current')
      .set('Authorization', auth)
      .send(COMPLETE)
      .expect(200);
    jest
      .spyOn(prisma.notification, 'create')
      .mockRejectedValueOnce(new Error('notifications down'));
    jest
      .spyOn(app.get(ChatService), 'postSystemMessage')
      .mockRejectedValueOnce(new Error('chat down'));
    const res = await submit(auth).expect(201);
    expect(await prisma.project.findUnique({ where: { id: res.body.id } })).not.toBeNull();
    expect(await prisma.message.count({ where: { projectId: res.body.id } })).toBe(0);
  });

  it("AD-9 AC1-AC7 (7.9, 7.12, 7.21, 7.22): the deadline is counted in the browser's time zone", async () => {
    const custom = new Date(Date.now() + 20 * DAY_MS).toISOString().slice(0, 10);
    const cases: [string, string | null, unknown, string, TaskTiming][] = [
      ['2_3_days', null, 'America/New_York', 'America/New_York', TaskTiming.TWO_TO_THREE_DAYS],
      ['1_week', null, 'Australia/Sydney', 'Australia/Sydney', TaskTiming.WITHIN_A_WEEK],
      ['custom', custom, 'Europe/London', 'Europe/London', TaskTiming.CUSTOM_DATE],
      ['24h', null, 'America/Los_Angeles', 'America/Los_Angeles', TaskTiming.WITHIN_24_HOURS],
      // 7.22: an unknown or broken time zone means India time, and submit still works.
      ['2_3_days', null, 'Mars/Olympus', 'Asia/Kolkata', TaskTiming.TWO_TO_THREE_DAYS],
      [
        '2_3_days',
        null,
        { zone: 'America/New_York' },
        'Asia/Kolkata',
        TaskTiming.TWO_TO_THREE_DAYS,
      ],
      ['none', null, 'America/New_York', 'America/New_York', TaskTiming.NO_FIXED_DEADLINE],
    ];
    for (const [timing, customDate, sentZone, usedZone, enumTiming] of cases) {
      const user = await makeUser(Role.CLIENT);
      const auth = await signToken(user);
      await post('/task-drafts', { category: 'writing' }, auth).expect(201);
      await request(server())
        .patch('/api/v1/task-drafts/current')
        .set('Authorization', auth)
        .send({ ...COMPLETE, timing, ...(customDate && { customDate }) })
        .expect(200);
      const before = new Date();
      const res = await post('/task-drafts/current/submit', { timeZone: sentZone }, auth).expect(
        201,
      );
      const after = new Date();
      const expected = [before, after].map((at) =>
        taskDeadline(
          enumTiming,
          customDate ? new Date(`${customDate}T00:00:00Z`) : null,
          usedZone,
          at,
        ),
      );
      expect(res.body.clientTimeZone).toBe(usedZone);
      const row = await prisma.project.findUniqueOrThrow({ where: { id: res.body.id } });
      expect(row.clientTimeZone).toBe(usedZone);
      if (enumTiming === TaskTiming.NO_FIXED_DEADLINE) {
        expect(res.body).toMatchObject({ deadline: null, deadlineAt: null });
        expect(row).toMatchObject({
          deadlineAt: null,
          deadlineDate: null,
          timelineType: 'FLEXIBLE',
        });
        continue;
      }
      if (enumTiming === TaskTiming.WITHIN_24_HOURS) {
        // AC2: exactly 24 hours after the moment of submission.
        const at = new Date(res.body.deadlineAt).getTime();
        expect(at).toBeGreaterThanOrEqual(before.getTime() + DAY_MS);
        expect(at).toBeLessThanOrEqual(after.getTime() + DAY_MS);
      } else {
        expect(expected.map((d) => d!.at.toISOString())).toContain(res.body.deadlineAt);
        // 23:59:59 on the deadline day, read in the client's own zone
        const local = new Intl.DateTimeFormat('en-GB', {
          timeZone: usedZone,
          hourCycle: 'h23',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }).format(new Date(res.body.deadlineAt));
        expect(local).toBe('23:59:59');
      }
      expect(expected.map((d) => d!.date.toISOString().slice(0, 10))).toContain(res.body.deadline);
      if (customDate) expect(res.body.deadline).toBe(customDate);
      expect(row.deadlineAt!.toISOString()).toBe(res.body.deadlineAt);
      expect(row.deadlineDate!.toISOString().slice(0, 10)).toBe(res.body.deadline);
      expect(row.timelineType).toBe('DEADLINE');
    }
  });

  it('AD-9 AC8: /work create, quick create and draft update count the chosen day in the client zone', async () => {
    const user = await makeUser(Role.CLIENT);
    const auth = await signToken(user);
    const body = {
      outcomeDescription: 'Build a landing page',
      category: 'WEBSITE_DEVELOPMENT',
      title: 'Landing page',
      timelineType: 'deadline',
      deadlineDate: '2027-06-15',
    };
    const row = (id: string) => prisma.project.findUniqueOrThrow({ where: { id } });

    // New York in June is UTC-4: 15 Jun 23:59:59 there is 16 Jun 03:59:59 UTC.
    const ny = await post('/work/requests', { ...body, timeZone: 'America/New_York' }, auth).expect(
      201,
    );
    expect(await row(ny.body.id)).toMatchObject({
      deadlineAt: new Date('2027-06-16T03:59:59.000Z'),
      clientTimeZone: 'America/New_York',
      deadlineDate: new Date('2027-06-15T00:00:00.000Z'),
    });

    // No time zone: India time, 15 Jun 23:59:59 IST.
    const india = await post('/work/requests', body, auth).expect(201);
    expect(await row(india.body.id)).toMatchObject({
      deadlineAt: new Date('2027-06-15T18:29:59.000Z'),
      clientTimeZone: 'Asia/Kolkata',
    });

    // ASAP with no day: no deadline moment.
    const asap = await post(
      '/work/requests',
      { ...body, timelineType: 'asap', deadlineDate: undefined, timeZone: 'Europe/London' },
      auth,
    ).expect(201);
    expect(await row(asap.body.id)).toMatchObject({
      deadlineAt: null,
      clientTimeZone: 'Europe/London',
    });

    // Quick create, signed in.
    const quick = await post(
      '/work/requests/quick',
      { ...body, title: undefined, timeZone: 'Australia/Sydney' },
      auth,
    ).expect(201);
    expect(await row(quick.body.project.id)).toMatchObject({
      deadlineAt: new Date('2027-06-15T13:59:59.000Z'), // Sydney in June is UTC+10
      clientTimeZone: 'Australia/Sydney',
    });

    // A draft submitted later, from London (UTC+1 in June).
    const draft = await post('/work/requests', { ...body, isDraft: true }, auth).expect(201);
    await request(server())
      .put(`/api/v1/work/drafts/${draft.body.id}`)
      .set('Authorization', auth)
      .send({ timeZone: 'Europe/London', submit: true })
      .expect(200);
    expect(await row(draft.body.id)).toMatchObject({
      deadlineAt: new Date('2027-06-15T22:59:59.000Z'),
      clientTimeZone: 'Europe/London',
      status: 'UNDER_REVIEW',
    });
  });

  it('AC10 (7.8): a first sentence under 4 characters gives "<Category> task"', async () => {
    const user = await makeUser(Role.CLIENT);
    const auth = await signToken(user);
    await post('/task-drafts', { category: 'writing' }, auth).expect(201);
    await request(server())
      .patch('/api/v1/task-drafts/current')
      .set('Authorization', auth)
      .send({
        ...COMPLETE,
        description: 'Hi. I need a blog post about solar panels for homes in Punjab.',
      })
      .expect(200);
    const res = await submit(auth).expect(201);
    expect(res.body.title).toBe('Writing & Content task');
  });

  it('AC15 (7.13): task files open only for the owner and staff, through 15-minute download links', async () => {
    const { cookie } = await guestWithCompleteDraft();
    const owner = await makeUser(Role.CLIENT);
    const ownerAuth = await signToken(owner);
    const task = (await submit(ownerAuth, cookie).expect(201)).body;
    const fileId = task.files[0].id as string;
    const linkFor = (auth: string, t = task.id, f = fileId) =>
      request(server()).post(`/api/v1/tasks/${t}/files/${f}/link`).set('Authorization', auth);

    const link = await linkFor(ownerAuth).expect(200);
    expect(link.body.url).toMatch(/^\/api\/v1\/tasks\/files\/download\?token=/);
    const minutes = (new Date(link.body.expiresAt).getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(14);
    expect(minutes).toBeLessThanOrEqual(15);

    const file = await request(server()).get(link.body.url).buffer(true).expect(200);
    expect(file.headers['content-disposition']).toBe('attachment; filename="brief.pdf"');
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(file.headers['content-security-policy']).toBe("sandbox; default-src 'none'");
    expect(file.headers['cache-control']).toBe('private, no-store');
    expect(Buffer.from(file.body).equals(PDF)).toBe(true);

    // Staff who can open the task can get a link too (work spec 1.4).
    for (const role of [Role.SUPPORT, Role.QQD, Role.ADMIN, Role.FOUNDER]) {
      await linkFor(await signToken(await makeUser(role))).expect(200);
    }
    // Only the supervisor assigned to the task (work spec 1.5, AD-13).
    const assigned = await makeUser(Role.SUPERVISOR);
    await prisma.project.update({
      where: { id: task.id },
      data: {
        supervisor: {
          create: { userId: assigned.id, name: 'S', role: 'Lead', specialization: 'Writing' },
        },
      },
    });
    await linkFor(await signToken(assigned)).expect(200);
    // A doer is refused on every task (work spec 1.7).
    const doer = await linkFor(await signToken(await makeUser(Role.DOER))).expect(403);
    expect(doer.body.message).toBe('access denied');
    // Another client and any other supervisor: the same 404 as a task that doesn't exist.
    for (const role of [Role.CLIENT, Role.SUPERVISOR]) {
      const res = await linkFor(await signToken(await makeUser(role))).expect(404);
      expect(res.body.message).toBe('task not found');
    }
    // A token that says "staff" for an account that is a client: the account's role decides.
    const pretender = await makeUser(Role.CLIENT);
    await linkFor(await signToken({ ...pretender, role: Role.SUPPORT })).expect(404);
    await request(server()).post(`/api/v1/tasks/${task.id}/files/${fileId}/link`).expect(401);
    // A file id from another task, a made-up id, or a broken id gives "file not found".
    const other = await makeUser(Role.CLIENT);
    const otherAuth = await signToken(other);
    await post('/task-drafts', { category: 'writing' }, otherAuth).expect(201);
    await request(server())
      .patch('/api/v1/task-drafts/current')
      .set('Authorization', otherAuth)
      .send(COMPLETE)
      .expect(200);
    const otherTask = (await submit(otherAuth).expect(201)).body;
    expect(
      (await linkFor(ownerAuth, task.id, '00000000-0000-4000-8000-000000000000').expect(404)).body
        .message,
    ).toBe('file not found');
    await linkFor(otherAuth, otherTask.id, fileId).expect(404);
    await linkFor(ownerAuth, 'not-a-uuid', fileId).expect(404);

    // An expired, changed, or draft-file token does not open the file.
    const jwt = app.get(JwtService);
    const realSecret = createHmac('sha256', process.env.JWT_SECRET!)
      .update('task-file-download')
      .digest('base64');
    const tokens = [
      // the right key, but expired
      await jwt.signAsync({ purpose: 'task-file', fileId }, { secret: realSecret, expiresIn: -10 }),
      // the right key, but a draft file link's purpose
      await jwt.signAsync(
        { purpose: 'draft-file', fileId },
        { secret: realSecret, expiresIn: 900 },
      ),
      // another key
      await jwt.signAsync(
        { purpose: 'task-file', fileId },
        { secret: 'x'.repeat(40), expiresIn: 900 },
      ),
      // a sign-in token
      ownerAuth.slice('Bearer '.length),
    ];
    for (const token of tokens) {
      await request(server()).get(`/api/v1/tasks/files/download?token=${token}`).expect(404);
    }
    await request(server()).get(`${link.body.url}x`).expect(404);
    await request(server()).get('/api/v1/tasks/files/download').expect(404);
  });
});
