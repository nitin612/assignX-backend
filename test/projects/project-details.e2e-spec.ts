/**
 * AD-12: open one task, through the real app (AppModule, global pipe, error filter and
 * logging as in main.ts) against a REAL Postgres.
 * Runs only when TEST_DATABASE_URL points at a disposable, migrated database.
 */
import {
  Controller,
  Get,
  INestApplication,
  Param,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { getStorageToken, ThrottlerStorageService } from '@nestjs/throttler';
import {
  AttachmentKind,
  ChatChannel,
  MessageSenderRole,
  MessageState,
  Prisma,
  ProjectDoerStatus,
  ProjectStatus,
  Role,
  TaskCategory,
  TaskTiming,
  User,
  UserStatus,
  WorkCategory,
} from '@prisma/client';
import { randomBytes, randomUUID } from 'crypto';
import request from 'supertest';
import { GlobalExceptionFilter } from '../../src/common/filters/global-exception.filter';
import { LoggingInterceptor } from '../../src/common/interceptors/logging.interceptor';
import { PrismaService } from '../../src/database/prisma/prisma.service';
import { CurrentUser, JwtPayload } from '../../src/modules/auth/decorators/current-user.decorator';
import { Roles } from '../../src/modules/auth/decorators/roles.decorator';
import { AuthModule } from '../../src/modules/auth/auth.module';
import { JwtAuthGuard } from '../../src/modules/auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../src/modules/auth/guards/roles.guard';
import { ProjectAccessService } from '../../src/modules/projects/project-access.service';
import { ProjectDetailsService } from '../../src/modules/projects/project-details.service';
import { unreadProjectIds } from '../../src/modules/projects/project-unread';
import { ProjectsModule } from '../../src/modules/projects/projects.module';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

/** A client-only route as AD-16 and AD-17 will write it: both guards, then ownTask. */
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.CLIENT)
@Controller('ad12-client-only')
class ClientOnlyProbe {
  constructor(private readonly access: ProjectAccessService) {}

  @Get(':id')
  own(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.access.ownTask(user, id);
  }
}

const unique = () => randomBytes(5).toString('hex');
let phones = Number(String(Date.now()).slice(-7)) * 100;
const phone = () => `+91${String(phones++).padStart(10, '9')}`;

const ACCEPTED_AT = new Date('2026-12-20T08:30:00.000Z');
const DEADLINE = new Date('2027-01-16T04:59:59.000Z');
const HOUR_MS = 60 * 60 * 1000;

d('open one task (AD-12, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const logged: string[] = [];

  type Who = 'client' | 'other' | 'supervisor' | 'supervisor2' | 'qqd' | 'support' | 'admin';
  let users: Record<Who | 'founder' | 'doer', User>;
  let supervisorId: string;
  const STAFF = ['qqd', 'support', 'admin', 'founder', 'supervisor'] as const;

  const tokenFor = (
    user: { id: string; email: string; role: Role },
    over: object = {},
    expiresIn = 3600,
  ) =>
    app
      .get(JwtService)
      .sign(
        { sub: user.id, email: user.email, role: user.role, ...over },
        { secret: process.env.JWT_SECRET, expiresIn },
      );
  const getPath = (path: string, user?: User) => {
    const req = request(app.getHttpServer()).get(`/api/v1${path}`);
    return user ? req.set('Authorization', `Bearer ${tokenFor(user)}`) : req;
  };
  const open = (user: User, idOrCode: string) => getPath(`/projects/${idOrCode}`, user);
  /** An error answer without the parts that differ on every request. */
  const errorOf = (body: Record<string, unknown>) => {
    const varying = ['path', 'timestamp', 'requestId'];
    return Object.fromEntries(Object.entries(body).filter(([key]) => !varying.includes(key)));
  };
  const NOT_FOUND = {
    success: false,
    statusCode: 404,
    message: 'task not found',
    error: 'NOT_FOUND',
  };

  const makeUser = (role: Role, over: Partial<Prisma.UserCreateInput> = {}) =>
    prisma.user.create({
      data: { email: `ad12-${role.toLowerCase()}-${unique()}@test.dev`, role, ...over },
    });

  const makeTask = (over: Partial<Prisma.ProjectUncheckedCreateInput> = {}) =>
    prisma.project.create({
      data: {
        projectCode: `AX-${randomBytes(4).toString('hex').toUpperCase()}`,
        clientId: users.client.id,
        title: 'Blog about solar panels',
        category: WorkCategory.CONTENT_WRITING,
        taskCategory: TaskCategory.WRITING_CONTENT,
        outcomeDescription: 'Write a 1,500 word blog about solar panels.',
        categoryAnswers: { tone: 'Formal', wordCount: 1500, writingKind: 'Blog or article' },
        extraNotes: 'Use simple English.',
        timing: TaskTiming.CUSTOM_DATE,
        customDate: new Date('2027-01-15T00:00:00.000Z'),
        deadlineAt: DEADLINE,
        clientTimeZone: 'America/New_York',
        termsAcceptedAt: ACCEPTED_AT,
        termsVersion: 'tos-2026-12',
        refundPolicyVersion: 'refund-2026-12',
        status: ProjectStatus.AWAITING_QUOTE,
        ...over,
      },
    });

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    const { AppModule } = await import('../../src/app.module');
    const module = await Test.createTestingModule({
      imports: [AppModule, AuthModule, ProjectsModule],
      controllers: [ClientOnlyProbe],
    }).compile();
    app = module.createNestApplication();
    const keep = (...parts: unknown[]) =>
      void logged.push(
        parts
          .map((p) => (p instanceof Error ? String(p.stack) : (JSON.stringify(p) ?? '')))
          .join(' '),
      );
    app.useLogger({ log: keep, warn: keep, error: keep, debug: keep, verbose: keep, fatal: keep });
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
    app.useGlobalInterceptors(new LoggingInterceptor());
    await app.init();
    prisma = app.get(PrismaService);

    users = {
      client: await makeUser(Role.CLIENT, { timezone: 'America/New_York' }),
      other: await makeUser(Role.CLIENT),
      supervisor: await makeUser(Role.SUPERVISOR, { timezone: 'Europe/London' }),
      supervisor2: await makeUser(Role.SUPERVISOR),
      qqd: await makeUser(Role.QQD),
      support: await makeUser(Role.SUPPORT),
      admin: await makeUser(Role.ADMIN),
      founder: await makeUser(Role.FOUNDER),
      doer: await makeUser(Role.DOER),
    };
    supervisorId = (
      await prisma.supervisor.create({
        data: { userId: users.supervisor.id, name: 'S', role: 'Lead', specialization: 'Writing' },
      })
    ).id;
  }, 60_000);

  beforeEach(() => {
    logged.length = 0;
    const store = app.get<ThrottlerStorageService>(getStorageToken());
    store.storage.clear();
    (store as unknown as { hitExpirations: Map<string, unknown> }).hitExpirations.clear();
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (users) {
      const ids = Object.values(users).map((u) => u.id);
      await prisma.project.deleteMany({ where: { clientId: { in: ids } } });
      await prisma.supervisor.deleteMany({ where: { id: supervisorId } });
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
    }
    await app?.close();
  });

  it('AC1, AC9, AC10, AC11: the client gets the whole task, in the agreed shape', async () => {
    const task = await makeTask();
    const chatMessage = await prisma.message.create({
      data: {
        projectId: task.id,
        channel: ChatChannel.CLIENT,
        senderRole: MessageSenderRole.CLIENT,
        senderId: users.client.id,
        body: 'hi',
        state: MessageState.DELIVERED,
      },
    });
    const file = (fileName: string, kind: AttachmentKind, messageId: string | null = null) =>
      prisma.projectAttachment.create({
        data: {
          projectId: task.id,
          fileName,
          fileUrl: '/x',
          fileType: 'application/pdf',
          fileSize: 1234,
          kind,
          messageId,
          storageKey: `k/${randomUUID()}`,
        },
      });
    const brief = await file('संक्षेप.pdf', AttachmentKind.BRIEF);
    await file('chat.pdf', AttachmentKind.CHAT, chatMessage.id);
    await file('in-a-message.pdf', AttachmentKind.BRIEF, chatMessage.id);
    await file('final.pdf', AttachmentKind.DELIVERABLE);

    const res = await open(users.client, task.id).expect(200);
    expect(res.body).toEqual({
      id: task.id,
      code: task.projectCode,
      title: 'Blog about solar panels',
      status: 'awaiting_quote',
      statusLabel: 'Preparing your quote',
      category: { slug: 'writing', name: 'Writing & Content' },
      brief: {
        description: 'Write a 1,500 word blog about solar panels.',
        extraNotes: 'Use simple English.',
        answers: [
          { key: 'writingKind', label: 'What kind of writing', value: 'Blog or article' },
          { key: 'wordCount', label: 'Approximate word count', value: 1500 },
          { key: 'tone', label: 'Tone', value: 'Formal' },
        ],
        urgency: 'STANDARD',
        timing: 'custom',
        customDate: '2027-01-15',
        deadlineUtc: '2027-01-16T04:59:59.000Z',
        clientTimeZone: 'America/New_York',
        attachments: [
          {
            id: brief.id,
            fileName: 'संक्षेप.pdf',
            mimeType: 'application/pdf',
            sizeBytes: 1234,
            createdAt: brief.createdAt.toISOString(),
          },
        ],
        agreement: {
          acceptedAt: ACCEPTED_AT.toISOString(),
          termsVersion: 'tos-2026-12',
          refundPolicyVersion: 'refund-2026-12',
        },
      },
      quote: null,
      payment: null,
      progress: null,
      delivery: null,
      completion: null,
      cancellation: null,
      allowedActions: ['edit', 'cancel'],
      hasUnread: false,
      createdAt: task.createdAt.toISOString(),
      updatedAt: task.updatedAt.toISOString(),
    });
  });

  it("AC1, AC2, AC16: another client's task, a missing one and a bad id give the same 404", async () => {
    const task = await makeTask();
    const draft = await makeTask({ status: ProjectStatus.DRAFT });
    const cases: [User, string][] = [
      [users.other, task.id],
      [users.other, task.projectCode],
      [users.client, randomUUID()],
      [users.client, 'AX-000000'],
      [users.client, 'abc'],
      [users.client, '123'],
      [users.client, 'null'],
      [users.client, '%00'],
      [users.client, 'AX-%25'],
      [users.client, `${task.projectCode}'--`],
      [users.client, 'x'.repeat(3000)],
      [users.client, draft.id],
      [users.admin, draft.id],
      [users.admin, 'abc'],
    ];
    for (const [user, id] of cases) {
      const res = await open(user, id);
      expect([id, res.status, errorOf(res.body)]).toEqual([id, 404, NOT_FOUND]);
    }
    // An address that is not valid encoding is refused by the framework, and not with a 500.
    expect((await open(users.client, '%E0%A4%A')).status).toBeLessThan(500);
  });

  it('AC3, AC4: staff open any task, a supervisor only an assigned one', async () => {
    const task = await makeTask({ supervisorId });
    for (const who of STAFF) {
      const res = await open(users[who], task.id).expect(200);
      expect(res.body.code).toBe(task.projectCode);
    }
    const refused = await open(users.supervisor2, task.id).expect(404);
    expect(errorOf(refused.body)).toEqual(NOT_FOUND);
    const unassigned = await makeTask();
    await open(users.supervisor, unassigned.id).expect(404);
    for (const who of ['qqd', 'support', 'admin', 'founder'] as const) {
      await open(users[who], unassigned.projectCode).expect(200);
    }
  });

  it('AC5: a client-only route refuses staff, and a founder acts only on their own task', async () => {
    const task = await makeTask({ supervisorId });
    const founders = await makeTask({ clientId: users.founder.id });
    const act = (user: User, id: string) => getPath(`/ad12-client-only/${id}`, user);
    const own = await act(users.client, task.projectCode.toLowerCase()).expect(200);
    expect(own.body).toEqual({
      id: task.id,
      projectCode: task.projectCode,
      clientId: users.client.id,
      status: 'AWAITING_QUOTE',
    });
    await act(users.founder, founders.id).expect(200);
    for (const user of [users.other, users.founder]) {
      expect(errorOf((await act(user, task.id).expect(404)).body)).toEqual(NOT_FOUND);
    }
    for (const who of ['qqd', 'support', 'admin', 'supervisor', 'supervisor2', 'doer'] as const) {
      const res = await act(users[who], task.id).expect(403);
      expect(res.body.message).toMatch(/^access denied/i);
    }
  });

  it('AC6: a doer gets "access denied", even on a task they work on', async () => {
    const task = await makeTask({ status: ProjectStatus.IN_PROGRESS });
    await prisma.projectDoer.create({
      data: {
        projectId: task.id,
        doerId: users.doer.id,
        discipline: 'Writing',
        payoutAmountInr: 1,
        offerExpiresAt: DEADLINE,
        status: ProjectDoerStatus.ACCEPTED,
      },
    });
    for (const id of [task.id, task.projectCode, randomUUID(), 'abc']) {
      const res = await open(users.doer, id).expect(403);
      expect(res.body.message).toBe('access denied');
    }
  });

  it('AC7: no, wrong or expired sign-in and a suspended or deleted account give 401', async () => {
    const task = await makeTask();
    const suspended = await makeUser(Role.CLIENT, { status: UserStatus.SUSPENDED });
    const removed = await makeUser(Role.ADMIN, { status: UserStatus.REMOVED });
    const signedOut = await prisma.refreshToken.create({
      data: {
        userId: users.client.id,
        tokenHash: unique(),
        expiresAt: DEADLINE,
        isRevoked: true,
      },
    });
    const headers = [
      undefined,
      'Bearer nonsense',
      `Basic ${tokenFor(users.client)}`,
      `Bearer ${tokenFor(users.client, {}, -60)}`,
      `Bearer ${app.get(JwtService).sign({ sub: users.client.id }, { secret: 'x'.repeat(40) })}`,
      `Bearer ${tokenFor(users.client, { sid: signedOut.id })}`,
      `Bearer ${tokenFor(suspended)}`,
      `Bearer ${tokenFor(removed)}`,
      `Bearer ${tokenFor({ ...users.admin, id: randomUUID() })}`,
    ];
    for (const header of headers) {
      const req = request(app.getHttpServer()).get(`/api/v1/projects/${task.id}`);
      const res = await (header ? req.set('Authorization', header) : req);
      expect(res.status).toBe(401);
      expect(JSON.stringify(res.body)).not.toContain(task.projectCode);
    }
    await prisma.user.deleteMany({ where: { id: { in: [suspended.id, removed.id] } } });
  });

  it('AC8: opens by id, by code, and by code in lower case', async () => {
    const task = await makeTask({ projectCode: `AX-${unique().toUpperCase()}` });
    for (const key of [
      task.id,
      task.id.toUpperCase(),
      task.projectCode,
      task.projectCode.toLowerCase(),
    ]) {
      expect((await open(users.client, key).expect(200)).body.id).toBe(task.id);
    }
  });

  it('AC9: a task without a form category and brief details still opens', async () => {
    const task = await makeTask({
      taskCategory: null,
      categoryAnswers: Prisma.DbNull,
      extraNotes: null,
      timing: null,
      customDate: null,
      deadlineAt: null,
      clientTimeZone: null,
      termsAcceptedAt: null,
      termsVersion: null,
      refundPolicyVersion: null,
      status: ProjectStatus.UNDER_REVIEW,
    });
    const { body } = await open(users.client, task.id).expect(200);
    expect(body).toMatchObject({
      status: 'awaiting_quote',
      category: { slug: 'other', name: 'Something Else' },
      brief: {
        extraNotes: null,
        answers: [],
        timing: 'none',
        customDate: null,
        deadlineUtc: null,
        attachments: [],
        agreement: { acceptedAt: null, termsVersion: null, refundPolicyVersion: null },
      },
    });
  });

  it('AC9: hasUnread follows the same rules as the chat inbox', async () => {
    const task = await makeTask({ supervisorId, status: ProjectStatus.IN_PROGRESS });
    const at = (minutes: number) => new Date(Date.UTC(2026, 11, 20, 10, minutes));
    const say = (over: Partial<Prisma.MessageUncheckedCreateInput>) =>
      prisma.message.create({
        data: {
          projectId: task.id,
          channel: ChatChannel.CLIENT,
          senderRole: MessageSenderRole.COORDINATOR,
          senderId: users.supervisor.id,
          body: 'hello',
          state: MessageState.DELIVERED,
          createdAt: at(1),
          ...over,
        },
      });
    const clear = () => prisma.message.deleteMany({ where: { projectId: task.id } });
    const unread = async (user: User) =>
      (await open(user, task.id).expect(200)).body.hasUnread as boolean;

    expect(await unread(users.client)).toBe(false);

    // Not unread: the internal channel, messages not visible to the client, and their own.
    await say({ channel: ChatChannel.INTERNAL });
    await say({ state: MessageState.HELD });
    await say({ state: MessageState.PENDING });
    await say({ state: MessageState.REMOVED });
    await say({ senderId: users.client.id, senderRole: MessageSenderRole.CLIENT });
    expect(await unread(users.client)).toBe(false);
    // Staff do see held messages in chat.
    expect(await unread(users.admin)).toBe(true);

    for (const over of [
      {},
      { state: MessageState.APPROVED },
      { senderId: null, senderRole: MessageSenderRole.SYSTEM },
    ]) {
      await clear();
      await say(over);
      expect(await unread(users.client)).toBe(true);
    }

    // Read up to that moment: read. A newer one: unread again. Each reader has their own mark.
    const key = { userId: users.client.id, projectId: task.id };
    await prisma.chatRead.create({
      data: { ...key, channel: ChatChannel.INTERNAL, lastReadAt: at(9) },
    });
    expect(await unread(users.client)).toBe(true);
    await prisma.chatRead.create({
      data: { ...key, channel: ChatChannel.CLIENT, lastReadAt: at(1) },
    });
    expect(await unread(users.client)).toBe(false);
    expect(await unread(users.admin)).toBe(true);
    await say({ createdAt: at(2) });
    expect(await unread(users.client)).toBe(true);

    // AD-15 asks about many tasks at once.
    const quiet = await makeTask();
    await expect(
      unreadProjectIds(prisma, users.client.id, [quiet.id, task.id, randomUUID()]),
    ).resolves.toEqual(new Set([task.id]));
  });

  it('AC12: allowed actions follow the status and payment, and staff get none', async () => {
    const rows: [Partial<Prisma.ProjectUncheckedCreateInput>, string[]][] = [
      [{ status: ProjectStatus.AWAITING_QUOTE }, ['edit', 'cancel']],
      [{ status: ProjectStatus.UNDER_REVIEW }, ['edit', 'cancel']],
      [{ status: ProjectStatus.AWAITING_PAYMENT }, ['cancel']],
      [{ status: ProjectStatus.AWAITING_PAYMENT, paidAt: ACCEPTED_AT }, []],
      [{ status: ProjectStatus.IN_PROGRESS }, []],
      [{ status: ProjectStatus.IN_REVIEW }, []],
      [{ status: ProjectStatus.DELIVERED }, []],
      [{ status: ProjectStatus.REVISION_REQUESTED }, []],
      [{ status: ProjectStatus.COMPLETED }, []],
      [{ status: ProjectStatus.CANCELLED }, []],
    ];
    for (const [over, actions] of rows) {
      const task = await makeTask({ ...over, supervisorId });
      expect((await open(users.client, task.id).expect(200)).body.allowedActions).toEqual(actions);
      const staff = await open(users.supervisor, task.id).expect(200);
      expect(staff.body.allowedActions).toEqual([]);
    }
    const task = await makeTask({ supervisorId });
    for (const who of STAFF) {
      expect((await open(users[who], task.id).expect(200)).body.allowedActions).toEqual([]);
    }
    const founders = await makeTask({ clientId: users.founder.id });
    const own = await open(users.founder, founders.id).expect(200);
    expect(own.body.allowedActions).toEqual(['edit', 'cancel']);
  });

  it('AC13: shows the quote once it exists, and when and why a task was cancelled', async () => {
    const quote = {
      quoteAmountMinor: 4500000,
      quoteCurrency: 'INR' as const,
      quoteNote: 'Two rounds of changes included.',
      quoteVersion: 2,
    };
    const later = new Date(Date.now() + HOUR_MS);
    const quoted = await makeTask({
      ...quote,
      quoteExpiresAt: later,
      status: ProjectStatus.AWAITING_PAYMENT,
    });
    expect((await open(users.client, quoted.id).expect(200)).body).toMatchObject({
      status: 'awaiting_payment',
      statusLabel: 'Quote ready',
      quote: {
        amountMinor: 4500000,
        currency: 'INR',
        note: 'Two rounds of changes included.',
        expiresAt: later.toISOString(),
        expired: false,
        version: 2,
      },
      cancellation: null,
    });

    const cancelled = await makeTask({
      ...quote,
      quoteExpiresAt: ACCEPTED_AT,
      status: ProjectStatus.CANCELLED,
      cancelledAt: ACCEPTED_AT,
      cancelReason: 'We hired someone else.',
    });
    expect((await open(users.client, cancelled.id).expect(200)).body).toMatchObject({
      status: 'cancelled',
      quote: { expired: true },
      cancellation: { cancelledAt: ACCEPTED_AT.toISOString(), reason: 'We hired someone else.' },
      payment: null,
      progress: null,
      delivery: null,
      completion: null,
    });
  });

  it('AC14: no role ever gets internal money, provider ids, people, chat files or storage keys', async () => {
    const mark = unique();
    const secret = (name: string) => `zz-${name}-${mark}`;
    const numbers = {
      quoteAmountInrPaise: 918273641,
      expectedDoerCostInr: 827364512,
      marginInr: 736451829,
      creditsAppliedInr: 645182973,
    };
    const planted: string[] = Object.values(numbers).map(String);
    const plant = (name: string) => {
      planted.push(secret(name));
      return secret(name);
    };
    const plantPhone = () => {
      const value = phone();
      planted.push(value);
      return value;
    };

    const supervisorUser = await makeUser(Role.SUPERVISOR, {
      email: plant('sup-user-mail'),
      fullName: plant('sup-user-name'),
      phoneE164: plantPhone(),
    });
    const supervisor = await prisma.supervisor.create({
      data: {
        userId: supervisorUser.id,
        name: plant('sup-name'),
        role: plant('sup-role'),
        specialization: plant('sup-spec'),
        email: plant('sup-mail'),
        phone: plantPhone(),
        avatarUrl: plant('sup-avatar'),
        bio: plant('sup-bio'),
      },
    });
    const doer = await makeUser(Role.DOER, {
      email: plant('doer-mail'),
      fullName: plant('doer-name'),
      phoneE164: plantPhone(),
      doerProfile: { create: { doerCode: plant('doer-code') } },
    });
    planted.push(supervisorUser.id, supervisor.id, doer.id);

    const base = {
      ...numbers,
      supervisorId: supervisor.id,
      quoteAmountMinor: 4500000,
      quoteCurrency: 'INR' as const,
      quoteVersion: 1,
      fxRate: '83.91827364',
      cancellationReason: 'REFUNDED' as const,
    };
    planted.push('83.918', 'REFUNDED');
    const tasks: string[] = [];
    for (const [i, status] of [
      ProjectStatus.AWAITING_PAYMENT,
      ProjectStatus.IN_PROGRESS,
      ProjectStatus.COMPLETED,
      ProjectStatus.CANCELLED,
    ].entries()) {
      const orderId = plant(`order-${i}`);
      const paymentId = plant(`payment-${i}`);
      const task = await makeTask({
        ...base,
        status,
        razorpayOrderId: orderId,
        razorpayPaymentId: paymentId,
        invoiceNumber: plant(`invoice-${i}`),
        currentPhase: plant(`phase-${i}`),
        activities: {
          create: {
            title: plant(`act-${i}`),
            description: 'x',
            authorName: plant(`author-${i}`),
            authorRole: 'Lead',
          },
        },
        doers: {
          create: {
            doerId: doer.id,
            discipline: plant(`discipline-${i}`),
            payoutAmountInr: 554433221,
            scopeNote: plant(`scope-${i}`),
            workingLink: plant(`link-${i}`),
            offerExpiresAt: DEADLINE,
            status: ProjectDoerStatus.ACCEPTED,
          },
        },
      });
      planted.push('554433221');
      const message = await prisma.message.create({
        data: {
          projectId: task.id,
          channel: ChatChannel.CLIENT,
          senderRole: MessageSenderRole.EXPERT,
          senderId: doer.id,
          body: plant(`message-${i}`),
          state: MessageState.DELIVERED,
        },
      });
      for (const kind of Object.values(AttachmentKind)) {
        const name = `${kind}-${i}`;
        await prisma.projectAttachment.create({
          data: {
            projectId: task.id,
            fileName: kind === AttachmentKind.BRIEF ? 'brief.pdf' : plant(`file-${name}`),
            fileUrl: plant(`url-${name}`),
            fileType: 'application/pdf',
            fileSize: 10,
            uploadedBy: plant(`uploader-${name}`),
            storageKey: plant(`key-${name}`),
            kind,
            messageId: kind === AttachmentKind.CHAT ? message.id : null,
          },
        });
      }
      tasks.push(task.id);
    }

    const readers: User[] = [
      users.client,
      users.qqd,
      users.support,
      users.admin,
      users.founder,
      supervisorUser,
    ];
    for (const reader of readers) {
      for (const id of tasks) {
        const res = await open(reader, id).expect(200);
        expect(res.body.brief.attachments.map((f: { fileName: string }) => f.fileName)).toEqual([
          'brief.pdf',
        ]);
        const text = JSON.stringify(res.body);
        expect(planted.filter((value) => text.includes(value))).toEqual([]);
        expect(text).not.toMatch(/margin|cost|razorpay|supervisor|doer|storage|fileUrl|clientId/i);
      }
    }
    for (const reader of [doer, users.other]) {
      const text = JSON.stringify((await open(reader, tasks[0])).body);
      expect(planted.filter((value) => text.includes(value))).toEqual([]);
    }

    await prisma.project.deleteMany({ where: { id: { in: tasks } } });
    await prisma.supervisor.delete({ where: { id: supervisor.id } });
    await prisma.user.deleteMany({ where: { id: { in: [supervisorUser.id, doer.id] } } });
  });

  it('AC15: the deadline is the same exact moment for every reader', async () => {
    const task = await makeTask({ supervisorId });
    for (const user of [users.client, ...STAFF.map((who) => users[who])]) {
      const res = await open(user, task.id).expect(200);
      expect(res.body.brief.deadlineUtc).toBe(DEADLINE.toISOString());
    }
  });

  it('AC17: nothing personal reaches the logs, on success, refusal or an unexpected error', async () => {
    const mark = unique();
    const task = await makeTask({
      title: `title-${mark}`,
      outcomeDescription: `description-${mark}`,
      extraNotes: `notes-${mark}`,
      categoryAnswers: { audience: `answer-${mark}` },
      status: ProjectStatus.CANCELLED,
      cancelledAt: ACCEPTED_AT,
      cancelReason: `reason-${mark}`,
      attachments: {
        create: { fileName: `file-${mark}`, fileUrl: `url-${mark}`, fileType: 'a/b', fileSize: 1 },
      },
    });
    const search = `?q=search-${mark}`;
    const res = await open(users.client, `${task.id}${search}`).expect(200);
    expect(JSON.stringify(res.body)).toContain(mark);
    await open(users.other, `${task.id}${search}`).expect(404);
    jest.spyOn(app.get(ProjectDetailsService), 'getDetails').mockRejectedValue(new Error('boom'));
    await open(users.client, `${task.id}${search}`).expect(500);

    expect(logged.filter((line) => line.includes(task.id)).length).toBeGreaterThanOrEqual(4);
    expect(logged.join('\n')).toContain('q=***');
    expect(logged.join('\n')).not.toContain(mark);
  });

  it('GET /projects/:idOrCode is tried last, so it never answers for a fixed path', () => {
    type Layer = { route?: { path: string } };
    const router = app.getHttpAdapter().getInstance().router as { stack: Layer[] };
    const paths = router.stack
      .map((layer) => layer.route?.path ?? '')
      .filter((path) => path.startsWith('/api/v1/projects'));
    expect(paths[paths.length - 1]).toBe('/api/v1/projects/:idOrCode');
  });
});
