/**
 * AD-15: my tasks with search, status filter and pages, through the real app (AppModule,
 * global pipe, error filter and logging as in main.ts) against a REAL Postgres.
 * Runs only when TEST_DATABASE_URL points at a disposable, migrated database.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { getStorageToken, ThrottlerStorageService } from '@nestjs/throttler';
import {
  ChatChannel,
  MessageSenderRole,
  MessageState,
  Prisma,
  ProjectStatus,
  Role,
  TaskCategory,
  User,
  UserStatus,
  WorkCategory,
} from '@prisma/client';
import { randomBytes } from 'crypto';
import request from 'supertest';
import { GlobalExceptionFilter } from '../../src/common/filters/global-exception.filter';
import { LoggingInterceptor } from '../../src/common/interceptors/logging.interceptor';
import { PrismaService } from '../../src/database/prisma/prisma.service';
import { ProjectList, ProjectListItem } from '../../src/modules/projects/projects-list.service';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

const HOUR_MS = 60 * 60 * 1000;
const unique = () => randomBytes(5).toString('hex');
const at = (minutes: number) => new Date(Date.UTC(2026, 11, 20, 10, minutes));

type TaskData = Partial<Prisma.ProjectUncheckedCreateInput>;

d('my tasks (AD-15, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  const logged: string[] = [];
  const userIds: string[] = [];
  /** New for every test, so each test knows exactly which tasks exist. */
  let client: User;
  let other: User;

  const makeUser = async (role: Role, over: Partial<Prisma.UserCreateInput> = {}) => {
    const user = await prisma.user.create({
      data: { email: `ad15-${role.toLowerCase()}-${unique()}@test.dev`, role, ...over },
    });
    userIds.push(user.id);
    return user;
  };
  const makeTask = (over: TaskData = {}) =>
    prisma.project.create({
      data: {
        projectCode: `AX-${randomBytes(6).toString('hex').toUpperCase()}`,
        clientId: client.id,
        title: 'Blog about solar panels',
        category: WorkCategory.CONTENT_WRITING,
        taskCategory: TaskCategory.WRITING_CONTENT,
        outcomeDescription: 'Write a blog.',
        status: ProjectStatus.AWAITING_QUOTE,
        ...over,
      },
    });
  const makeTasks = async (list: TaskData[]) => {
    const made: { id: string }[] = [];
    for (const over of list) made.push(await makeTask(over));
    return made.map((task) => task.id);
  };

  /** The request limit is not what these tests are about, and some send over 100 requests. */
  const clearRequestLimit = () => {
    const store = app.get<ThrottlerStorageService>(getStorageToken());
    store.storage.clear();
    (store as unknown as { hitExpirations: Map<string, unknown> }).hitExpirations.clear();
  };
  const get = (user: User | null, query: string | Record<string, unknown> = {}) => {
    clearRequestLimit();
    const req = request(app.getHttpServer()).get('/api/v1/projects').query(query);
    if (!user) return req;
    const token = app
      .get(JwtService)
      .sign(
        { sub: user.id, email: user.email, role: user.role },
        { secret: process.env.JWT_SECRET, expiresIn: 3600 },
      );
    return req.set('Authorization', `Bearer ${token}`);
  };
  const list = async (query: string | Record<string, unknown> = {}, user = client) =>
    (await get(user, query).expect(200)).body as ProjectList;
  const titles = async (query: Record<string, unknown>) =>
    (await list(query)).items.map((item) => item.title).sort();
  const ids = (body: ProjectList) => body.items.map((item) => item.id);

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    const { AppModule } = await import('../../src/app.module');
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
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
  }, 60_000);

  beforeEach(async () => {
    client = await makeUser(Role.CLIENT);
    other = await makeUser(Role.CLIENT);
    logged.length = 0;
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (prisma) {
      await prisma.project.deleteMany({ where: { clientId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    }
    await app?.close();
  });

  it('AC1, AC3, AC13: every status with its label and quick action, and no drafts', async () => {
    const statuses = Object.values(ProjectStatus);
    await makeTasks(statuses.map((status) => ({ status, title: status })));
    const body = await list();
    expect(body.total).toBe(9);
    const shown = Object.fromEntries(
      body.items.map((i) => [i.title, [i.status, i.statusLabel, i.quickAction]]),
    );
    expect(shown).toEqual({
      UNDER_REVIEW: ['awaiting_quote', 'Preparing your quote', 'view'],
      AWAITING_QUOTE: ['awaiting_quote', 'Preparing your quote', 'view'],
      AWAITING_PAYMENT: ['awaiting_payment', 'Quote ready', 'pay_now'],
      IN_PROGRESS: ['in_progress', 'In progress', 'view'],
      REVISION_REQUESTED: ['in_progress', 'In progress', 'view'],
      IN_REVIEW: ['in_review', 'Final checks', 'view'],
      DELIVERED: ['delivered', 'Ready for your approval', 'review'],
      COMPLETED: ['completed', 'Completed', 'view'],
      CANCELLED: ['cancelled', 'Cancelled', 'view'],
    });
  });

  it("AC1: no filter, search or page ever shows another client's task", async () => {
    const statuses = Object.values(ProjectStatus);
    const mine = new Set(await makeTasks(statuses.map((status) => ({ status, title: 'Bakery' }))));
    const theirCode = `AX-${unique().toUpperCase()}`;
    await makeTasks(
      statuses.map((status, i) => ({
        status,
        title: 'Bakery',
        clientId: other.id,
        ...(i === 1 && { projectCode: theirCode }),
      })),
    );
    const searches = ['', 'bakery', 'AX-', '%', '_', "' OR 1=1 --", "%') OR ('1'='1", other.id];
    const filters = [
      'all',
      'awaiting_payment',
      'in_progress',
      'ready_for_approval',
      'completed',
      'cancelled',
    ];
    for (const filter of filters) {
      for (const q of searches) {
        for (const page of [1, 2, 3]) {
          const body = await list({ filter, q, page, pageSize: 5 });
          expect(ids(body).filter((id) => !mine.has(id))).toEqual([]);
          expect(body.total).toBeLessThanOrEqual(9);
          expect(body.attention).toEqual({
            quotesAwaitingPayment: 1,
            deliveriesAwaitingApproval: 1,
          });
        }
      }
    }
    expect(await list({ q: theirCode })).toMatchObject({ items: [], total: 0 });
    // Asking for another client by name is refused, not ignored.
    await get(client, { clientId: other.id }).expect(400);
  });

  it('AC1: staff and doers get "access denied", a founder sees only their own tasks', async () => {
    await makeTask();
    for (const role of [Role.DOER, Role.SUPERVISOR, Role.QQD, Role.SUPPORT, Role.ADMIN]) {
      const res = await get(await makeUser(role)).expect(403);
      expect(res.body.message).toMatch(/^access denied/i);
      expect(res.body.items).toBeUndefined();
    }
    const founder = await makeUser(Role.FOUNDER);
    expect(await list({}, founder)).toMatchObject({ items: [], total: 0 });
    const own = await makeTask({ clientId: founder.id });
    const body = await list({}, founder);
    expect([ids(body), body.total]).toEqual([[own.id], 1]);
  });

  it('401 without a sign-in and for a suspended account', async () => {
    await get(null).expect(401);
    await get(await makeUser(Role.CLIENT, { status: UserStatus.SUSPENDED })).expect(401);
  });

  it('AC2: each row has exactly the agreed fields', async () => {
    const quoted = await makeTask({
      title: 'Quoted',
      status: ProjectStatus.AWAITING_PAYMENT,
      deadlineAt: new Date('2027-01-16T04:59:59.000Z'),
      quoteAmountMinor: 4500000,
      quoteCurrency: 'USD',
      quoteNote: 'planted-note',
      marginInr: 987654,
      expectedDoerCostInr: 876543,
      razorpayOrderId: 'planted-order',
      createdAt: at(1),
      updatedAt: at(2),
    });
    const plain = await makeTask({ title: 'Plain', taskCategory: null, updatedAt: at(3) });
    const res = await get(client).expect(200);
    expect(res.body).toEqual({
      attention: { quotesAwaitingPayment: 1, deliveriesAwaitingApproval: 0 },
      items: [
        {
          id: quoted.id,
          code: quoted.projectCode,
          title: 'Quoted',
          category: { slug: 'writing', name: 'Writing & Content' },
          status: 'awaiting_payment',
          statusLabel: 'Quote ready',
          quote: { amountMinor: 4500000, currency: 'USD' },
          deadlineUtc: '2027-01-16T04:59:59.000Z',
          createdAt: at(1).toISOString(),
          updatedAt: at(2).toISOString(),
          hasUnread: false,
          actionRequired: true,
          quickAction: 'pay_now',
        },
        {
          id: plain.id,
          code: plain.projectCode,
          title: 'Plain',
          category: { slug: 'other', name: 'Something Else' },
          status: 'awaiting_quote',
          statusLabel: 'Preparing your quote',
          quote: null,
          deadlineUtc: null,
          createdAt: plain.createdAt.toISOString(),
          updatedAt: at(3).toISOString(),
          hasUnread: false,
          actionRequired: false,
          quickAction: 'view',
        },
      ],
      page: 1,
      pageSize: 10,
      total: 2,
    });
  });

  it('AC2: hasUnread is told for each task on its own', async () => {
    const [unread, read, own] = await makeTasks([{}, {}, {}]);
    const say = (projectId: string, senderId: string | null) =>
      prisma.message.create({
        data: {
          projectId,
          channel: ChatChannel.CLIENT,
          senderRole: senderId ? MessageSenderRole.CLIENT : MessageSenderRole.SYSTEM,
          senderId,
          body: 'hello',
          state: MessageState.DELIVERED,
          createdAt: at(1),
        },
      });
    await say(unread, null);
    await say(read, null);
    await say(own, client.id);
    await prisma.chatRead.create({
      data: {
        userId: client.id,
        projectId: read,
        channel: ChatChannel.CLIENT,
        lastReadAt: at(2),
      },
    });
    const flags = Object.fromEntries((await list()).items.map((i) => [i.id, i.hasUnread]));
    expect(flags).toEqual({ [unread]: true, [read]: false, [own]: false });
  });

  it('AC4, AC5: tasks to act on come first, then the most recently changed', async () => {
    const quote = { quoteAmountMinor: 100, quoteCurrency: 'INR' } as const;
    const pay = { status: ProjectStatus.AWAITING_PAYMENT };
    const inTime = (ms: number) => new Date(Date.now() + ms);
    // [title, has to act, data], changed one minute after another: the last one is the newest.
    const cases: [string, boolean, TaskData][] = [
      ['delivered', true, { status: ProjectStatus.DELIVERED }],
      ['quote, no expiry', true, { ...pay, ...quote }],
      // Within hours, so a wrong time zone in the comparison would show.
      ['quote, expires soon', true, { ...pay, ...quote, quoteExpiresAt: inTime(60_000) }],
      ['quote, just expired', false, { ...pay, ...quote, quoteExpiresAt: inTime(-60_000) }],
      ['no quote yet', false, pay],
      ['paid', false, { ...quote, status: ProjectStatus.IN_PROGRESS }],
      ['cancelled', false, { ...quote, status: ProjectStatus.CANCELLED }],
    ];
    await makeTasks(cases.map(([title, , over], i) => ({ ...over, title, updatedAt: at(i) })));
    const body = await list();
    expect(body.items.map((i) => [i.title, i.actionRequired])).toEqual([
      ['quote, expires soon', true],
      ['quote, no expiry', true],
      ['delivered', true],
      ['cancelled', false],
      ['paid', false],
      ['no quote yet', false],
      ['quote, just expired', false],
    ]);
  });

  it('AC4: the expiry is right whatever time zone the database session uses', async () => {
    const quote = { quoteAmountMinor: 100, quoteCurrency: 'INR' } as const;
    await makeTasks(
      [
        { title: 'open', quoteExpiresAt: new Date(Date.now() + HOUR_MS) },
        { title: 'expired', quoteExpiresAt: new Date(Date.now() - HOUR_MS) },
      ].map((over) => ({ ...quote, status: ProjectStatus.AWAITING_PAYMENT, ...over })),
    );
    const { ProjectsListService } =
      await import('../../src/modules/projects/projects-list.service');
    for (const zone of ['Asia/Kolkata', 'America/New_York']) {
      const items = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT set_config('TimeZone', ${zone}, true)`;
        const service = new ProjectsListService(tx as unknown as PrismaService);
        const user = { sub: client.id, email: client.email, role: client.role };
        return (await service.list(user, { filter: 'all', q: '', page: 1, pageSize: 10 })).items;
      });
      expect(items.map((i) => [i.title, i.actionRequired])).toEqual([
        ['open', true],
        ['expired', false],
      ]);
    }
  });

  it('AC6: every task shows once over all pages, also when all times are equal', async () => {
    const made = await makeTasks(
      Array.from({ length: 23 }, (_, i) => ({
        updatedAt: at(0),
        status: i % 4 === 0 ? ProjectStatus.DELIVERED : ProjectStatus.IN_PROGRESS,
      })),
    );
    const first = await list();
    expect(first).toMatchObject({ page: 1, pageSize: 10, total: 23 });
    expect(first.items).toHaveLength(10);

    for (const pageSize of [1, 7, 10, 50]) {
      const seen: ProjectListItem[] = [];
      for (let page = 1; page <= Math.ceil(23 / pageSize); page++) {
        const body = await list({ page, pageSize });
        expect(body).toMatchObject({ page, pageSize, total: 23 });
        seen.push(...body.items);
      }
      expect(seen.map((i) => i.id).sort()).toEqual([...made].sort());
      expect(seen.slice(0, 6).every((i) => i.actionRequired)).toBe(true);
      // The same order for every page size.
      expect(seen.slice(0, 10).map((i) => i.id)).toEqual(ids(first));
    }
  });

  it('AC7, AC11: each filter shows its statuses, and works together with the search', async () => {
    const statuses = Object.values(ProjectStatus);
    await makeTasks(statuses.map((status) => ({ status, title: `Bakery ${status}` })));
    await makeTasks(statuses.map((status) => ({ status, title: `Garden ${status}` })));
    const table: Record<string, string[]> = {
      awaiting_payment: ['AWAITING_PAYMENT'],
      in_progress: [
        'AWAITING_QUOTE',
        'IN_PROGRESS',
        'IN_REVIEW',
        'REVISION_REQUESTED',
        'UNDER_REVIEW',
      ],
      ready_for_approval: ['DELIVERED'],
      completed: ['COMPLETED'],
      cancelled: ['CANCELLED'],
    };
    for (const [filter, expected] of Object.entries(table)) {
      const both = ['Bakery', 'Garden'].flatMap((word) => expected.map((s) => `${word} ${s}`));
      expect(await titles({ filter, pageSize: 50 })).toEqual(both);
      expect(await titles({ filter, q: 'bakery' })).toEqual(expected.map((s) => `Bakery ${s}`));
      expect((await list({ filter, q: 'bakery', pageSize: 1 })).total).toBe(expected.length);
    }
    expect((await list({ filter: 'all' })).total).toBe(18);
  });

  it('AC8, AC9: the search finds any part of the title or the code, and nothing else', async () => {
    const mark = unique();
    // A fixed code would clash with rows a stopped run left behind.
    await prisma.project.deleteMany({ where: { projectCode: 'AX-4B9F21' } });
    await makeTasks([
      { title: 'Landing page for my Bakery', projectCode: 'AX-4B9F21' },
      {
        title: 'Other',
        projectCode: 'AX-ZZZZZZ-15',
        outcomeDescription: `only here ${mark}`,
        extraNotes: mark,
        categoryAnswers: { tone: mark },
        quoteNote: mark,
        cancelReason: mark,
      },
    ]);
    for (const q of ['bakery', 'BAKERY', 'page for', '4b9f', 'ax-4B9f21']) {
      expect([q, await titles({ q })]).toEqual([q, ['Landing page for my Bakery']]);
    }
    expect(await list({ q: mark })).toMatchObject({ items: [], total: 0 });
  });

  it('AC10: spaces around are ignored, and %, _ and \\ are plain characters', async () => {
    const all = ['100% cotton', 'back\\slash', "it's", 'plain', 'snake_case', 'हिंदी ब्लॉग'].sort();
    await makeTasks(all.map((title) => ({ title })));
    const cases: [string, string[]][] = [
      ['', all],
      ['   ', all],
      ['  plain\t', ['plain']],
      ['%', ['100% cotton']],
      ['0% c', ['100% cotton']],
      ['_', ['snake_case']],
      ['\\', ['back\\slash']],
      ['k\\s', ['back\\slash']],
      ['\\%', []],
      ['p%n', []],
      ['pl_in', []],
      ["'", ["it's"]],
      ['हिंदी', ['हिंदी ब्लॉग']],
    ];
    for (const [q, expected] of cases) expect([q, await titles({ q })]).toEqual([q, expected]);
  });

  it('AC12: the attention counts ignore the search, the filter and the page', async () => {
    const attention = { quotesAwaitingPayment: 2, deliveriesAwaitingApproval: 3 };
    await makeTasks([
      ...Array<TaskData>(2).fill({ status: ProjectStatus.AWAITING_PAYMENT }),
      ...Array<TaskData>(3).fill({ status: ProjectStatus.DELIVERED }),
      { status: ProjectStatus.COMPLETED },
      { status: ProjectStatus.DRAFT },
    ]);
    for (const query of [
      {},
      { q: 'nothing like this' },
      { filter: 'completed' },
      { filter: 'awaiting_payment', q: 'solar' },
      { page: 99 },
      { pageSize: 1 },
    ]) {
      expect((await list(query)).attention).toEqual(attention);
    }
  });

  it('AC14: no match or a page past the end is an empty list with the right total', async () => {
    expect(await list()).toEqual({
      attention: { quotesAwaitingPayment: 0, deliveriesAwaitingApproval: 0 },
      items: [],
      page: 1,
      pageSize: 10,
      total: 0,
    });
    await makeTasks([{}, {}, {}]);
    expect(await list({ q: 'nothing like this' })).toMatchObject({ items: [], total: 0 });
    for (const page of [2, 2 ** 31, 999_999_999_999_999]) {
      expect(await list({ page, pageSize: 50 })).toMatchObject({ items: [], page, total: 3 });
    }
  });

  it('AC15: a wrong value gives 400 with the wrong field named, and never a 500', async () => {
    const cases: [string, string[]][] = [
      ['filter=unknown', ['filter']],
      ['page=0', ['page']],
      ['pageSize=51', ['pageSize']],
      [`q=${'x'.repeat(101)}`, ['q']],
      ['filter=x&page=0&pageSize=0', ['filter', 'page', 'pageSize']],
      ['q=a&q=b', ['q']],
      ['page=1&page=2', ['page']],
      ['pageSize=5&pageSize=5', ['pageSize']],
      ['filter=all&filter=completed', ['filter']],
      ['q[]=a', ['q[]']],
      ['q[contains]=a', ['q[contains]']],
      ['filter[0]=all', ['filter[0]']],
      ['page=-1', ['page']],
      ['page=1e400', ['page']],
      [`page=${'9'.repeat(30)}`, ['page']],
      ['q=%00', ['q']],
      ['sort=title', ['sort']],
      ['__proto__=x', ['__proto__']],
      ['constructor=x', ['constructor']],
    ];
    for (const [query, fields] of cases) {
      const res = await get(client, query);
      const named = (res.body.errors as { field: string; reason: string }[] | undefined)?.map(
        (e) => e.field,
      );
      expect([query, res.status, named]).toEqual([query, 400, fields]);
      expect(typeof res.body.message).toBe('string');
    }
    // Broken encoding is just text to search for.
    for (const q of ['%E0%A4%A', '%', '%ED%A0%80', '%F0%9F%98%80']) {
      await get(client, `q=${q}`).expect(200);
    }
  });

  it('the search text and titles never reach the logs, on success, refusal or a failure', async () => {
    const mark = unique();
    await makeTask({ title: `title-${mark}` });
    logged.length = 0;
    expect((await list({ q: mark })).total).toBe(1);
    await get(client, `q=${mark}&page=0`).expect(400);
    await get(client, `q=${mark}&q=${mark}`).expect(400);
    await get(client, `q[]=${mark}`).expect(400);
    await get(null, { q: mark }).expect(401);
    await get(client, `q=${mark}%00`).expect(400);
    // The database itself fails on a query that holds the search text.
    const real = prisma.$queryRaw.bind(prisma);
    jest
      .spyOn(prisma, '$queryRaw')
      .mockImplementation(((...args: Parameters<typeof real>) =>
        args.length > 2
          ? real`SELECT 1 / 0 FROM projects WHERE title ILIKE ${mark} OR 1 / 0 = 1`
          : real(...args)) as never);
    await get(client, { q: mark }).expect(500);
    expect(logged.join('\n')).toContain('Unexpected server error');
    expect(logged.join('\n')).toContain('q=***');
    expect(logged.join('\n')).not.toContain(mark);
  });
});
