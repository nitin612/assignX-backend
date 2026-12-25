/**
 * AD-17: cancel a task before payment, through the real app (AppModule, global pipe, error
 * filter and logging as in main.ts) against a REAL Postgres.
 * Runs only when TEST_DATABASE_URL points at a disposable, migrated database.
 *
 * No payment or quote code exists yet, so the race tests write what it will write, in real
 * transactions that follow the shared rule: lock the project row first, then check and save.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { getStorageToken, ThrottlerStorageService } from '@nestjs/throttler';
import {
  PaymentOrderStatus,
  Prisma,
  ProjectStatus,
  Role,
  TaskCategory,
  User,
  WorkCategory,
} from '@prisma/client';
import { randomBytes, randomUUID } from 'crypto';
import request from 'supertest';
import { GlobalExceptionFilter } from '../../src/common/filters/global-exception.filter';
import { LoggingInterceptor } from '../../src/common/interceptors/logging.interceptor';
import { PrismaService } from '../../src/database/prisma/prisma.service';
import { AuthModule } from '../../src/modules/auth/auth.module';
import { ChatLifecycleService } from '../../src/modules/chat/chat-lifecycle.service';
import { ChatService } from '../../src/modules/chat/chat.service';
import { ProjectsModule } from '../../src/modules/projects/projects.module';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

const unique = () => randomBytes(5).toString('hex');
const MINUTE = 60_000;
const PAID_AT = new Date('2026-12-20T08:30:00.000Z');
const NOT_ALLOWED = {
  success: false,
  statusCode: 422,
  code: 'CANCEL_NOT_ALLOWED',
  message: 'This task can no longer be cancelled here. Please contact Support.',
  error: 'UNPROCESSABLE_ENTITY',
};
const IN_PROGRESS = {
  success: false,
  statusCode: 409,
  message: 'A payment for this task is in progress. Please wait a moment and try again.',
  error: 'CONFLICT',
};
const NOT_FOUND = {
  success: false,
  statusCode: 404,
  message: 'task not found',
  error: 'NOT_FOUND',
};

d('cancel a task (AD-17, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const logged: string[] = [];
  type Who = 'client' | 'other' | 'supervisor' | 'qqd' | 'support' | 'admin' | 'founder' | 'doer';
  let users: Record<Who, User>;

  const call = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, user?: User) => {
    const req = request(app.getHttpServer())[method](`/api/v1${path}`);
    if (!user) return req;
    const token = app
      .get(JwtService)
      .sign(
        { sub: user.id, email: user.email, role: user.role },
        { secret: process.env.JWT_SECRET, expiresIn: 3600 },
      );
    return req.set('Authorization', `Bearer ${token}`);
  };
  const cancel = (id: string, body?: object, user: User = users.client) =>
    call('post', `/projects/${id}/cancel`, user).send(body);
  /** An error answer without the parts that differ on every request. */
  const errorOf = (body: Record<string, unknown>) => {
    const varying = ['path', 'timestamp', 'requestId'];
    return Object.fromEntries(Object.entries(body).filter(([key]) => !varying.includes(key)));
  };

  const makeTask = (over: Partial<Prisma.ProjectUncheckedCreateInput> = {}) =>
    prisma.project.create({
      data: {
        projectCode: `AX-${randomBytes(4).toString('hex').toUpperCase()}`,
        clientId: users.client.id,
        title: 'Blog about solar panels',
        category: WorkCategory.CONTENT_WRITING,
        taskCategory: TaskCategory.WRITING_CONTENT,
        outcomeDescription: 'Write a 1,500 word blog about solar panels.',
        categoryAnswers: { tone: 'Formal' },
        extraNotes: 'Use simple English.',
        status: ProjectStatus.AWAITING_PAYMENT,
        ...over,
      },
    });
  const orderData = (
    projectId: string,
    ageMs = 0,
    over: Partial<Prisma.PaymentOrderUncheckedCreateInput> = {},
  ): Prisma.PaymentOrderUncheckedCreateInput => {
    const id = randomUUID();
    return {
      projectId,
      clientId: users.client.id,
      quoteVersion: 1,
      currency: 'INR',
      quoteAmountMinor: 1000,
      quoteAmountInrPaise: 1000,
      payableMinor: 1000,
      razorpayOrderId: `order_${id}`,
      receipt: id,
      idempotencyKey: id,
      createdAt: new Date(Date.now() - ageMs),
      ...over,
    };
  };
  const row = (id: string) =>
    prisma.project.findUniqueOrThrow({ where: { id }, include: { attachments: true } });

  /** How often the cancel was recorded, announced in chat and notified. */
  const traces = async (id: string) => {
    const [audits, lines, notifications] = await Promise.all([
      prisma.auditLog.count({ where: { targetId: id, action: 'PROJECT_CANCELLED' } }),
      prisma.message.count({ where: { projectId: id, systemEvent: 'cancelled' } }),
      prisma.notification.count({ where: { projectId: id, title: 'Task cancelled' } }),
    ]);
    return { audits, lines, notifications };
  };
  const ONCE = { audits: 1, lines: 1, notifications: 1 };
  const NEVER = { audits: 0, lines: 0, notifications: 0 };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    const { AppModule } = await import('../../src/app.module');
    const module = await Test.createTestingModule({
      imports: [AppModule, AuthModule, ProjectsModule],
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
    // One listening server, so requests sent together really run together.
    await app.listen(0);
    prisma = app.get(PrismaService);

    const make = (role: Role) =>
      prisma.user.create({
        data: { email: `ad17-${role.toLowerCase()}-${unique()}@test.dev`, role },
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

  beforeEach(() => {
    logged.length = 0;
    const store = app.get<ThrottlerStorageService>(getStorageToken());
    store.storage.clear();
    (store as unknown as { hitExpirations: Map<string, unknown> }).hitExpirations.clear();
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (users) {
      const clientId = { in: Object.values(users).map((u) => u.id) };
      await prisma.paymentOrder.deleteMany({ where: { clientId } });
      await prisma.project.deleteMany({ where: { clientId } });
      // The users stay: audit_logs is append-only, so a user with an entry cannot be deleted.
    }
    await app?.close();
  });

  describe('who and when', () => {
    it.each([
      ProjectStatus.UNDER_REVIEW,
      ProjectStatus.AWAITING_QUOTE,
      ProjectStatus.AWAITING_PAYMENT,
    ])('AC1, AC3: the client cancels their own unpaid task in %s, at once', async (status) => {
      const task = await makeTask({ status });
      const before = Date.now();
      const res = await cancel(task.id).expect(200);
      expect(res.body).toEqual({
        id: task.id,
        status: 'cancelled',
        statusLabel: 'Cancelled',
        cancelledAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
      });
      expect(Date.parse(res.body.cancelledAt)).toBeGreaterThanOrEqual(before);
      const saved = await row(task.id);
      expect(saved.status).toBe('CANCELLED');
      expect(saved.cancelledAt?.toISOString()).toBe(res.body.cancelledAt);
    });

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
        const res = await cancel(id, {}, user).expect(404);
        expect(errorOf(res.body)).toEqual(NOT_FOUND);
      }
      expect((await row(task.id)).status).toBe('AWAITING_PAYMENT');
      const own = await makeTask({ clientId: users.founder.id });
      await cancel(own.id, {}, users.founder).expect(200);
    });

    it('AC1: staff and doers get "access denied", and no sign-in gives 401', async () => {
      const task = await makeTask();
      for (const who of ['supervisor', 'qqd', 'support', 'admin', 'doer'] as const) {
        const res = await cancel(task.id, {}, users[who]).expect(403);
        expect(res.body.message).toMatch(/^access denied/i);
      }
      await call('post', `/projects/${task.id}/cancel`).expect(401);
      expect((await row(task.id)).status).toBe('AWAITING_PAYMENT');
      expect(await traces(task.id)).toEqual(NEVER);
    });
  });

  describe('the reason', () => {
    it.each([
      ['no body', undefined, null],
      ['an empty body', {}, null],
      ['null', { reason: null }, null],
      ['only spaces', { reason: '  ' }, null],
      ['a reason', { reason: ' We hired someone else. ' }, 'We hired someone else.'],
      ['500 characters', { reason: 'x'.repeat(500) }, 'x'.repeat(500)],
      ['500 characters outside the basic plane', { reason: '😀'.repeat(500) }, '😀'.repeat(500)],
      ['a zero character', { reason: 'a\u0000b' }, 'ab'],
      ['half an emoji', { reason: 'a\ud83d' }, 'a\ufffd'],
    ])('AC2: works with %s', async (_name, body, saved) => {
      const task = await makeTask();
      await cancel(task.id, body).expect(200);
      expect((await row(task.id)).cancelReason).toBe(saved);
    });

    it.each([
      ['501 characters', { reason: 'x'.repeat(501) }, /reason.*500/],
      ['too many characters with a variation mark', { reason: '❤️'.repeat(300) }, /reason.*500/],
      ['a number', { reason: 5 }, /reason must be text/],
      ['an object', { reason: { a: 1 } }, /reason must be text/],
      ['a list', { reason: ['a'] }, /reason must be text/],
      ['an unknown field', { reason: 'a', refund: true }, /refund/],
    ])('AC2: refuses %s and names the field', async (_name, body, message) => {
      const task = await makeTask();
      const res = await cancel(task.id, body).expect(400);
      expect(res.body.message).toMatch(message);
      expect((await row(task.id)).status).toBe('AWAITING_PAYMENT');
      expect(await traces(task.id)).toEqual(NEVER);
    });
  });

  it('AC3: no request turns a cancelled task back', async () => {
    const task = await makeTask({ status: ProjectStatus.AWAITING_QUOTE });
    await cancel(task.id).expect(200);
    const before = await row(task.id);
    await call('patch', `/projects/${task.id}`, users.client).send({ description: 'Again' });
    await call('put', `/work/drafts/${task.id}`, users.client).send({ submit: true });
    await call('delete', `/work/drafts/${task.id}`, users.client);
    await call('post', `/projects/${task.id}/messages`, users.client).send({ body: 'hi' });
    await cancel(task.id).expect(200);
    expect(await row(task.id)).toEqual(before);
  });

  it('AC4: the task keeps its brief and files, and stores who cancelled it and when', async () => {
    const task = await makeTask({
      attachments: {
        create: { fileName: 'brief.pdf', fileUrl: '/x', fileType: 'application/pdf', fileSize: 9 },
      },
    });
    const before = await row(task.id);
    const res = await cancel(task.id, { reason: 'Not needed' }).expect(200);
    const after = await row(task.id);
    expect(after).toEqual({
      ...before,
      status: 'CANCELLED',
      cancelledAt: new Date(res.body.cancelledAt),
      cancellationReason: 'CLIENT_CANCELLED',
      cancelReason: 'Not needed',
      updatedAt: after.updatedAt,
    });
    const details = await call('get', `/projects/${task.id}`, users.client).expect(200);
    expect(details.body).toMatchObject({
      status: 'cancelled',
      cancellation: { cancelledAt: res.body.cancelledAt, reason: 'Not needed' },
      allowedActions: [],
    });
    expect(details.body.brief.attachments).toHaveLength(1);

    const audits = await prisma.auditLog.findMany({ where: { targetId: task.id } });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actorId: users.client.id,
      role: 'CLIENT',
      action: 'PROJECT_CANCELLED',
      targetType: 'project',
    });
    expect(JSON.stringify(audits)).not.toContain('Not needed');
  });

  it('AC5: the chat shows the line and refuses new messages', async () => {
    const task = await makeTask();
    await cancel(task.id).expect(200);
    const chat = await call('get', `/projects/${task.id}/messages`, users.client).expect(200);
    expect(JSON.stringify(chat.body)).toContain('This task was cancelled');
    await call('post', `/projects/${task.id}/messages`, users.client)
      .send({ body: 'hello', clientMessageId: randomUUID() })
      .expect(422);
    expect(await prisma.message.count({ where: { projectId: task.id } })).toBe(1);
  });

  it('AC6: the client gets one notification that the task was cancelled', async () => {
    const task = await makeTask();
    await cancel(task.id, { reason: 'Private words' }).expect(200);
    const sent = await prisma.notification.findMany({
      where: { projectId: task.id, category: 'work' },
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      userId: users.client.id,
      title: 'Task cancelled',
      projectTitle: task.title,
      isRead: false,
    });
    expect(sent[0].message).toContain(task.projectCode);
    expect(JSON.stringify(sent)).not.toContain('Private words');
  });

  it('AC7: a task cannot be deleted', async () => {
    const task = await makeTask();
    for (const who of ['client', 'admin', 'founder'] as const) {
      await call('delete', `/projects/${task.id}`, users[who]).expect(404);
    }
    expect((await row(task.id)).status).toBe('AWAITING_PAYMENT');
  });

  it('AC8: a paid task and a task in any other status are refused and do not change', async () => {
    const rows: Partial<Prisma.ProjectUncheckedCreateInput>[] = [
      { status: ProjectStatus.AWAITING_PAYMENT, paidAt: PAID_AT },
      { status: ProjectStatus.AWAITING_QUOTE, paidAt: PAID_AT },
      { status: ProjectStatus.IN_PROGRESS },
      { status: ProjectStatus.IN_REVIEW },
      { status: ProjectStatus.DELIVERED },
      { status: ProjectStatus.REVISION_REQUESTED },
      { status: ProjectStatus.COMPLETED },
      { status: ProjectStatus.CANCELLED, cancelledAt: PAID_AT, cancellationReason: 'REFUNDED' },
      { status: ProjectStatus.CANCELLED, cancelledAt: PAID_AT, cancellationReason: 'ADMIN' },
    ];
    for (const over of rows) {
      const task = await makeTask(over);
      const before = await row(task.id);
      const res = await cancel(task.id, { reason: 'x' }).expect(422);
      expect(errorOf(res.body)).toEqual(NOT_ALLOWED);
      expect(await row(task.id)).toEqual(before);
      expect(await traces(task.id)).toEqual(NEVER);
    }
  });

  describe('a payment that was started', () => {
    it.each([PaymentOrderStatus.CREATED, PaymentOrderStatus.ATTEMPTED])(
      'AC9: 14 minutes ago (%s) gives 409; after 15 minutes the cancel works',
      async (status) => {
        const task = await makeTask();
        const order = await prisma.paymentOrder.create({
          data: orderData(task.id, 14 * MINUTE, { status }),
        });
        const res = await cancel(task.id).expect(409);
        expect(errorOf(res.body)).toEqual(IN_PROGRESS);
        expect((await row(task.id)).status).toBe('AWAITING_PAYMENT');
        expect(await prisma.paymentOrder.findUnique({ where: { id: order.id } })).toEqual(order);
        expect(await traces(task.id)).toEqual(NEVER);

        await prisma.paymentOrder.update({
          where: { id: order.id },
          data: { createdAt: new Date(Date.now() - 15 * MINUTE) },
        });
        const done = await cancel(task.id).expect(200);
        const old = await prisma.paymentOrder.findUniqueOrThrow({ where: { id: order.id } });
        expect(old.status).toBe('SUPERSEDED');
        expect(old.supersededAt?.toISOString()).toBe(done.body.cancelledAt);
      },
    );

    it('AC9: finished orders, and orders of another task, do not matter', async () => {
      const task = await makeTask();
      const another = await makeTask();
      const superseded = await prisma.paymentOrder.create({
        data: orderData(task.id, 0, { status: 'SUPERSEDED', supersededAt: PAID_AT }),
      });
      const unapplied = await prisma.paymentOrder.create({
        data: orderData(task.id, 0, { status: 'UNAPPLIED', paidAt: PAID_AT }),
      });
      const elsewhere = await prisma.paymentOrder.create({ data: orderData(another.id) });
      await cancel(task.id).expect(200);
      for (const order of [superseded, unapplied, elsewhere]) {
        expect(await prisma.paymentOrder.findUnique({ where: { id: order.id } })).toEqual(order);
      }
    });

    it('AC8: an order that is paid is never cancelled over', async () => {
      const task = await makeTask();
      const paid = await prisma.paymentOrder.create({
        data: orderData(task.id, 60 * MINUTE, { status: 'PAID', paidAt: PAID_AT }),
      });
      expect(errorOf((await cancel(task.id).expect(422)).body)).toEqual(NOT_ALLOWED);
      expect(await prisma.paymentOrder.findUnique({ where: { id: paid.id } })).toEqual(paid);
    });
  });

  it('AC11: cancelling again gives the same task and time, and repeats nothing', async () => {
    const task = await makeTask();
    const first = await cancel(task.id, { reason: 'first' }).expect(200);
    const again = await cancel(task.id, { reason: 'second' }).expect(200);
    expect(again.body).toEqual(first.body);
    expect((await row(task.id)).cancelReason).toBe('first');
    expect(await traces(task.id)).toEqual(ONCE);
  });

  describe('when a part fails', () => {
    it('AC12: the chat line fails: still 200, cancelled and notified', async () => {
      const task = await makeTask();
      jest.spyOn(app.get(ChatService), 'postSystemMessage').mockRejectedValue(new Error('down'));
      await cancel(task.id).expect(200);
      expect(await traces(task.id)).toEqual({ audits: 1, lines: 0, notifications: 1 });
    });

    it('AC12: the notification fails: still 200, cancelled and in the chat', async () => {
      const task = await makeTask();
      jest.spyOn(prisma.notification, 'create').mockRejectedValue(new Error('down'));
      await cancel(task.id).expect(200);
      expect(await traces(task.id)).toEqual({ audits: 1, lines: 1, notifications: 0 });
    });

    it('AC12: everything after the save throws: still 200 and cancelled', async () => {
      const task = await makeTask();
      jest.spyOn(prisma.notification, 'create').mockRejectedValue(new Error('down'));
      jest
        .spyOn(app.get(ChatLifecycleService), 'onProjectEvent')
        .mockRejectedValue(new Error('down'));
      await cancel(task.id).expect(200);
      expect((await row(task.id)).status).toBe('CANCELLED');
    });

    it('the audit entry fails: nothing is saved, nobody is told, and trying again works', async () => {
      const task = await makeTask();
      await prisma.paymentOrder.create({ data: orderData(task.id, 20 * MINUTE) });
      const mark = `reason-${unique()}`;
      await prisma.$executeRaw`
        ALTER TABLE audit_logs ADD CONSTRAINT ad17_refuse
        CHECK (action <> 'PROJECT_CANCELLED') NOT VALID`;
      try {
        const res = await cancel(task.id, { reason: mark }).expect(500);
        expect(JSON.stringify(res.body)).not.toMatch(/audit|constraint|code/);
      } finally {
        await prisma.$executeRaw`ALTER TABLE audit_logs DROP CONSTRAINT ad17_refuse`;
      }
      expect(await row(task.id)).toMatchObject({ status: 'AWAITING_PAYMENT', cancelReason: null });
      expect(await prisma.paymentOrder.findFirst({ where: { projectId: task.id } })).toMatchObject({
        status: 'CREATED',
        supersededAt: null,
      });
      expect(await traces(task.id)).toEqual(NEVER);
      expect(logged.join('\n')).not.toContain(mark);
      await cancel(task.id, { reason: mark }).expect(200);
      expect(await traces(task.id)).toEqual(ONCE);
    });
  });

  it('the reason never reaches the logs, whatever the answer', async () => {
    const mark = `reason-${unique()}`;
    const reason = { reason: mark };
    const task = await makeTask();
    const paid = await makeTask({ paidAt: PAID_AT });
    const paying = await makeTask();
    await prisma.paymentOrder.create({ data: orderData(paying.id) });
    await cancel(paid.id, reason).expect(422);
    await cancel(paying.id, reason).expect(409);
    await cancel(task.id, reason, users.other).expect(404);
    await cancel(task.id, reason, users.admin).expect(403);
    await cancel(task.id, { reason: mark.repeat(40) }).expect(400);
    await cancel(task.id, { ...reason, more: mark }).expect(400);
    await cancel(task.id, reason).expect(200);
    await cancel(task.id, reason).expect(200);
    expect(logged.some((line) => line.includes(task.id))).toBe(true);
    expect(logged.join('\n')).not.toContain(mark);
  });

  describe('at the same moment', () => {
    type Tx = Prisma.TransactionClient;
    const lock = async (tx: Tx, id: string) => {
      const [locked] = await tx.$queryRaw<{ status: ProjectStatus; quoted: number }[]>`
        SELECT status, quote_version AS quoted FROM projects WHERE id = ${id}::uuid FOR UPDATE`;
      return locked;
    };
    const markPaid = async (tx: Tx, id: string) => {
      await tx.project.update({
        where: { id },
        data: { status: ProjectStatus.IN_PROGRESS, paidAt: new Date(), paidAmount: 10 },
      });
    };
    /** What payment capture must do: lock the task, check it, then mark it paid. */
    const pay = (id: string) =>
      prisma.$transaction(async (tx) => {
        if ((await lock(tx, id)).status !== ProjectStatus.AWAITING_PAYMENT) return false;
        await markPaid(tx, id);
        return true;
      });
    const quote = (id: string) =>
      prisma.$transaction(async (tx) => {
        if ((await lock(tx, id)).status !== ProjectStatus.AWAITING_QUOTE) return false;
        await tx.project.update({
          where: { id },
          data: { status: ProjectStatus.AWAITING_PAYMENT, quoteVersion: { increment: 1 } },
        });
        return true;
      });

    /** Waits until `count` sessions of this database are waiting for a lock. */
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
    /** Runs `during` while this test's own transaction holds what `hold` took. */
    const whileHolding = async <T>(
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
    const start = (id: string, body?: object) => cancel(id, body).then((res) => res);

    it('AC10: the payment holds the task first: the cancel waits, then is refused', async () => {
      const task = await makeTask();
      const { answer } = await whileHolding(
        (tx) => lock(tx, task.id),
        async () => {
          const answer = start(task.id);
          await untilWaiting(1);
          return { answer };
        },
        (tx) => markPaid(tx, task.id),
      );
      const res = await answer;
      expect([res.status, errorOf(res.body)]).toEqual([422, NOT_ALLOWED]);
      expect(await row(task.id)).toMatchObject({ status: 'IN_PROGRESS', cancelledAt: null });
      expect(await traces(task.id)).toEqual(NEVER);
    });

    it('AC10: the cancel holds the task first: the payment waits, then finds it cancelled', async () => {
      const task = await makeTask();
      const { answer, payment } = await whileHolding(
        // Stops the cancel at its audit entry, when it has locked and changed the task.
        (tx) => tx.$executeRaw`LOCK TABLE audit_logs IN SHARE MODE`,
        async () => {
          const answer = start(task.id);
          await untilWaiting(1);
          const payment = pay(task.id);
          await untilWaiting(2);
          expect((await row(task.id)).status).toBe('AWAITING_PAYMENT'); // not committed yet
          return { answer, payment };
        },
      );
      expect((await answer).status).toBe(200);
      expect(await payment).toBe(false);
      expect(await row(task.id)).toMatchObject({ status: 'CANCELLED', paidAt: null });
      expect(await traces(task.id)).toEqual(ONCE);
    });

    it('AC10: started together, many times: exactly one of them works', async () => {
      const seen = { paid: 0, cancelled: 0 };
      for (let i = 0; i < 30; i++) {
        const task = await makeTask();
        const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
        // The request takes a few ms to reach the lock, so the payment starts 0 to 9 ms later.
        const [res, paid] = await Promise.all([
          start(task.id),
          wait(i % 10).then(() => pay(task.id)),
        ]);
        const saved = await row(task.id);
        if (paid) {
          seen.paid++;
          expect([res.status, res.body.code]).toEqual([422, 'CANCEL_NOT_ALLOWED']);
          expect(saved).toMatchObject({ status: 'IN_PROGRESS', cancelledAt: null });
          expect(saved.paidAt).not.toBeNull();
          expect(await traces(task.id)).toEqual(NEVER);
        } else {
          seen.cancelled++;
          expect(res.status).toBe(200);
          expect(saved).toMatchObject({ status: 'CANCELLED', paidAt: null });
          expect(await traces(task.id)).toEqual(ONCE);
        }
      }
      expect(seen.paid + seen.cancelled).toBe(30);
    });

    it('AC9, AC10: a payment order made just before the cancel gets the lock gives 409', async () => {
      const task = await makeTask();
      const { answer } = await whileHolding(
        (tx) => lock(tx, task.id),
        async () => {
          const answer = start(task.id);
          await untilWaiting(1);
          return { answer };
        },
        (tx) => tx.paymentOrder.create({ data: orderData(task.id) }),
      );
      const res = await answer;
      expect([res.status, errorOf(res.body)]).toEqual([409, IN_PROGRESS]);
      expect((await row(task.id)).status).toBe('AWAITING_PAYMENT');
    });

    it('a quote set at the same moment is never lost and never brings the task back', async () => {
      for (let i = 0; i < 15; i++) {
        const task = await makeTask({ status: ProjectStatus.AWAITING_QUOTE });
        const [res, quoted] = await Promise.all([start(task.id), quote(task.id)]);
        expect(res.status).toBe(200);
        expect(await row(task.id)).toMatchObject({
          status: 'CANCELLED',
          quoteVersion: quoted ? 1 : 0,
        });
        expect(await traces(task.id)).toEqual(ONCE);
      }
    });

    it('AC11: many cancels at once give one cancel, one record, one line, one notification', async () => {
      const task = await makeTask();
      const reasons = Array.from({ length: 6 }, (_, i) => `reason ${i}`);
      // They queue for the row, so none can finish before others have started.
      const { answers } = await whileHolding(
        (tx) => lock(tx, task.id),
        async () => {
          const answers = reasons.map((reason) => start(task.id, { reason }));
          await untilWaiting(2);
          return { answers };
        },
      );
      const results = await Promise.all(answers);
      expect(results.map((r) => r.status)).toEqual(reasons.map(() => 200));
      const saved = await row(task.id);
      for (const { body } of results) {
        expect(body).toEqual({
          id: task.id,
          status: 'cancelled',
          statusLabel: 'Cancelled',
          cancelledAt: saved.cancelledAt?.toISOString(),
        });
      }
      expect(reasons).toContain(saved.cancelReason);
      expect(await traces(task.id)).toEqual(ONCE);
    });
  });
});
