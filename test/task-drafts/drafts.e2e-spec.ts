/**
 * AD-5: start, read, change and delete a task draft, through the real app (AppModule,
 * global pipe and error filter as in main.ts) against a REAL Postgres.
 * Runs only when TEST_DATABASE_URL points at a disposable, migrated database.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { getStorageToken, ThrottlerStorageService } from '@nestjs/throttler';
import { Role } from '@prisma/client';
import cookieParser from 'cookie-parser';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import request from 'supertest';
import { GlobalExceptionFilter } from '../../src/common/filters/global-exception.filter';
import { PrismaService } from '../../src/database/prisma/prisma.service';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;
const COOKIE = 'ax_draft';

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

function setCookieOf(res: request.Response): string | undefined {
  return ([] as string[])
    .concat(res.headers['set-cookie'] ?? [])
    .find((c) => c.startsWith(`${COOKIE}=`));
}

d('task drafts API (AD-5, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let storageRoot: string;
  const u = () => `ad5-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

  /** A browser: remembers its draft cookie like a real one, optionally signed in. */
  const browser = (token?: string) => {
    let cookie: string | undefined;
    type Call = Promise<request.Response> & {
      expect: (status: number, body?: unknown) => Promise<request.Response>;
    };
    const send = (method: 'get' | 'post' | 'patch' | 'delete', p: string, body?: object): Call => {
      let req = request(app.getHttpServer())[method](`/api/v1/task-drafts${p}`);
      if (cookie) req = req.set('Cookie', cookie);
      if (token) req = req.set('Authorization', `Bearer ${token}`);
      const done = (body !== undefined ? req.send(body) : req).then((res) => {
        const set = setCookieOf(res);
        if (set) {
          const value = set.split(';')[0];
          cookie =
            /Expires=Thu, 01 Jan 1970/.test(set) || value === `${COOKIE}=` ? undefined : value;
        }
        return res;
      });
      return Object.assign(done, {
        expect: async (status: number, expected?: unknown) => {
          const res = await done;
          if (res.status !== status) {
            throw new Error(`expected ${status}, got ${res.status}: ${JSON.stringify(res.body)}`);
          }
          if (expected !== undefined) expect(res.body).toEqual(expected);
          return res;
        },
      });
    };
    return {
      start: (body: object) => send('post', '', body),
      get: () => send('get', '/current'),
      patch: (body: object) => send('patch', '/current', body),
      remove: () => send('delete', '/current'),
      get cookie() {
        return cookie;
      },
    };
  };

  const signIn = async (role: Role = Role.CLIENT) => {
    const user = await prisma.user.create({ data: { email: `${u()}@test.dev`, role } });
    const token = await jwt.signAsync(
      { sub: user.id, email: user.email, role },
      { secret: process.env.JWT_SECRET },
    );
    return { user, token };
  };

  const addFile = async (draftId: string) => {
    const storageKey = `task-drafts/${draftId}/${u()}.pdf`;
    fs.mkdirSync(path.join(storageRoot, 'task-drafts', draftId), { recursive: true });
    fs.writeFileSync(path.join(storageRoot, storageKey), 'pdf');
    return prisma.taskDraftFile.create({
      data: {
        draftId,
        fileName: 'brief.pdf',
        fileType: 'application/pdf',
        sizeBytes: 3,
        storageKey,
      },
    });
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ad5-storage-'));
    process.env.CHAT_STORAGE_DIR = storageRoot;
    app = await buildApp();
    prisma = app.get(PrismaService);
    jwt = app.get(JwtService);
  });

  // The start limit (20 an hour, AC15) has its own suite below; here every test is a fresh
  // visitor, so the hit counter starts empty.
  beforeEach(() => {
    const store = app.get<ThrottlerStorageService>(getStorageToken());
    store.storage.clear();
    (store as unknown as { hitExpirations: Map<string, unknown> }).hitExpirations.clear();
  });

  afterAll(async () => {
    fs.rmSync(storageRoot, { recursive: true, force: true });
    await app?.close();
  });

  it('AC1 (1.1): a guest can start, see, change and delete their own draft', async () => {
    const b = browser();
    const started = await b.start({ description: 'I need a logo for my bakery' }).expect(201);
    expect(started.body).toMatchObject({
      description: 'I need a logo for my bakery',
      step: 1,
      category: null,
    });
    expect(b.cookie).toBeDefined();

    const read = await b.get().expect(200);
    expect(read.body.draft.id).toBe(started.body.id);

    const changed = await b.patch({ category: 'design', step: 2 }).expect(200);
    expect(changed.body).toMatchObject({ category: 'design', step: 2 });

    await b.remove().expect(200, { deleted: true });
    await b.get().expect(200, { draft: null });
  });

  it('AC1 (1.1, 1.2): a signed-in client can do the same, and the draft is on their account', async () => {
    const { user, token } = await signIn();
    const b = browser(token);
    const started = await b.start({ category: 'it' }).expect(201);
    const row = await prisma.taskDraft.findUniqueOrThrow({ where: { id: started.body.id } });
    expect(row.clientId).toBe(user.id);
    await browser(token).get().expect(200); // another device, same account
    await b.patch({ description: 'Fix the checkout bug' }).expect(200);
    await b.remove().expect(200);
  });

  it('a doer gets "access denied"', async () => {
    const { token } = await signIn(Role.DOER);
    const res = await browser(token).start({ description: 'x' }).expect(403);
    expect(res.body.message).toBe('access denied');
  });

  it('AC2 (3.1): starts with a description, a category or both; refuses a description of only spaces', async () => {
    await browser().start({ category: 'writing' }).expect(201);
    await browser().start({ description: 'Blog posts', category: 'writing' }).expect(201);
    const res = await browser().start({ description: '     ' }).expect(400);
    expect(res.body.errors).toEqual([
      { field: 'description', reason: 'must contain at least one character that is not a space' },
    ]);
  });

  it('AC3 (3.2): starting a new draft deletes the unfinished one and its files', async () => {
    const b = browser();
    const first = await b.start({ description: 'First idea' }).expect(201);
    const file = await addFile(first.body.id);
    const second = await b.start({ description: 'Second idea' }).expect(201);

    expect(await prisma.taskDraft.findUnique({ where: { id: first.body.id } })).toBeNull();
    expect(await prisma.taskDraftFile.findUnique({ where: { id: file.id } })).toBeNull();
    expect(fs.existsSync(path.join(storageRoot, 'task-drafts', first.body.id))).toBe(false);
    const read = await b.get().expect(200);
    expect(read.body.draft.id).toBe(second.body.id);
  });

  it('AC3 (3.2): for a client, a new draft on another device replaces the old one', async () => {
    const { user, token } = await signIn();
    await browser(token).start({ description: 'On my laptop' }).expect(201);
    await browser(token).start({ description: 'On my phone' }).expect(201);
    const drafts = await prisma.taskDraft.findMany({
      where: { clientId: user.id, submittedAt: null },
    });
    expect(drafts.map((x) => x.description)).toEqual(['On my phone']);
  });

  it('2.7, 3.2: one client starting drafts from 5 tabs at once gets 5 clean answers and 1 unfinished draft', async () => {
    const { user, token } = await signIn();
    const results = await Promise.all(
      [0, 1, 2, 3, 4].map((i) =>
        request(app.getHttpServer())
          .post('/api/v1/task-drafts')
          .set('Authorization', `Bearer ${token}`)
          .send({ description: `Tab ${i}` }),
      ),
    );
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201, 201]);
    const left = await prisma.taskDraft.findMany({
      where: { clientId: user.id, submittedAt: null },
    });
    expect(left).toHaveLength(1);
    expect(results.map((r) => r.body.id)).toContain(left[0].id);
    const { draft } = (await browser(token).get().expect(200)).body;
    expect(draft.id).toBe(left[0].id);
  });

  it('the 4 draft APIs are documented in Swagger under "Task drafts"', () => {
    const doc = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    const start = doc.paths['/api/v1/task-drafts']?.post;
    const current = doc.paths['/api/v1/task-drafts/current'];
    expect(start?.tags).toEqual(['Task drafts']);
    expect(Object.keys(start?.responses ?? {})).toEqual(
      expect.arrayContaining(['201', '400', '403', '429']),
    );
    expect(JSON.stringify(start?.requestBody)).toContain('"category"');
    expect(Object.keys(current ?? {}).sort()).toEqual(['delete', 'get', 'patch']);
    expect(JSON.stringify(current?.patch?.requestBody)).toContain('"answers"');
    expect(Object.keys(current?.patch?.responses ?? {})).toEqual(
      expect.arrayContaining(['200', '400', '404', '409', '500']),
    );
  });

  it('AC4 (3.3): returns every saved answer, the files, the step and the last change time', async () => {
    const b = browser();
    const started = await b.start({ category: 'writing' }).expect(201);
    await b
      .patch({
        answers: { writingKind: 'Script', wordCount: '1200', tone: 'Formal' },
        step: 3,
        extraNotes: 'UK spelling',
      })
      .expect(200);
    await addFile(started.body.id);
    const { draft } = (await b.get().expect(200)).body;
    expect(draft).toMatchObject({
      id: started.body.id,
      step: 3,
      category: 'writing',
      answers: { writingKind: 'Script', wordCount: '1200', tone: 'Formal' },
      extraNotes: 'UK spelling',
      timing: 'none',
      urgency: 'standard',
      files: [{ name: 'brief.pdf', type: 'application/pdf', sizeBytes: 3 }],
    });
    expect(new Date(draft.lastChangedAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  it('AC4 (3.3): with no draft the answer is { draft: null }', async () => {
    await browser().get().expect(200, { draft: null });
  });

  it('AC5 (3.4): fields not sent stay the same, and a field sent empty is cleared', async () => {
    const b = browser();
    await b.start({ category: 'writing', description: 'Ten blog posts' }).expect(201);
    await b.patch({
      extraNotes: 'Keep it short',
      timing: 'custom',
      customDate: '2027-02-01',
      answers: { tone: 'Formal' },
    });
    let res = await b.patch({ urgency: 'express' }).expect(200);
    expect(res.body).toMatchObject({
      extraNotes: 'Keep it short',
      timing: 'custom',
      customDate: '2027-02-01',
      urgency: 'express',
      description: 'Ten blog posts',
      answers: { tone: 'Formal' },
    });
    res = await b
      .patch({ extraNotes: '', customDate: null, timing: null, answers: { tone: '' } })
      .expect(200);
    expect(res.body).toMatchObject({
      extraNotes: null,
      customDate: null,
      timing: 'none',
      answers: {},
    });
  });

  it('AC6 (3.5): the step must be a whole number from 1 to 6', async () => {
    const b = browser();
    await b.start({ description: 'Steps' }).expect(201);
    for (const step of [0, 7, 2.5, '3', null]) {
      const res = await b.patch({ step }).expect(400);
      expect(res.body.errors).toEqual([
        { field: 'step', reason: 'must be a whole number from 1 to 6' },
      ]);
    }
    await b.patch({ step: 6 }).expect(200);
  });

  it('AC7 (3.6): a guest at step 6 comes back at 5; a signed-in client at 5 or 6 comes back at 4', async () => {
    const guest = browser();
    await guest.start({ description: 'Guest' }).expect(201);
    await guest.patch({ step: 6 }).expect(200);
    expect((await guest.get()).body.draft.step).toBe(5);

    const { token } = await signIn();
    const client = browser(token);
    await client.start({ description: 'Client' }).expect(201);
    await client.patch({ step: 5 }).expect(200);
    expect((await client.get()).body.draft.step).toBe(4);
    await client.patch({ step: 6 }).expect(200);
    expect((await client.get()).body.draft.step).toBe(4);
  });

  it('AC8 (3.7): changing the category clears its answers and keeps description, notes, files, timing and urgency', async () => {
    const b = browser();
    const started = await b
      .start({ category: 'writing', description: 'Copy for my site' })
      .expect(201);
    await b.patch({
      answers: { writingKind: 'Website copy', tone: 'Playful' },
      extraNotes: 'n',
      timing: '24h',
      urgency: 'urgent',
    });
    await addFile(started.body.id);
    const res = await b.patch({ category: 'design' }).expect(200);
    expect(res.body).toMatchObject({
      category: 'design',
      answers: {},
      description: 'Copy for my site',
      extraNotes: 'n',
      timing: '24h',
      urgency: 'urgent',
      files: [{ name: 'brief.pdf' }],
    });
    // The same category again does not clear anything.
    await b.patch({ answers: { designKind: 'Logo' } }).expect(200);
    expect((await b.patch({ category: 'design' }).expect(200)).body.answers).toEqual({
      designKind: 'Logo',
    });
  });

  it('AC9 (3.8): saving accepts missing required answers and checks kind, lists, category and length', async () => {
    const b = browser();
    await b.start({ category: 'marketing' }).expect(201);
    await b.patch({ answers: { competitors: 'Acme' } }).expect(200); // required ones still missing: fine
    const res = await b
      .patch({
        answers: {
          marketingAreas: 'SEO',
          marketingGoal: 'Fame',
          designKind: 'Logo',
          competitors: 'x'.repeat(301),
        },
      })
      .expect(400);
    expect(res.body.errors.map((e: { field: string }) => e.field).sort()).toEqual([
      'answers.competitors',
      'answers.designKind',
      'answers.marketingAreas',
      'answers.marketingGoal',
    ]);
  });

  it('7.3: contact details are refused, naming the field', async () => {
    const b = browser();
    await b.start({ description: 'Contact test' }).expect(201);
    const res = await b.patch({ email: 'a@b.com', phone: '98765', name: 'Asha' }).expect(400);
    expect(res.body.errors.map((e: { field: string }) => e.field).sort()).toEqual([
      'email',
      'name',
      'phone',
    ]);
    const row = await prisma.taskDraft.findFirstOrThrow({ where: { description: 'Contact test' } });
    expect(JSON.stringify(row)).not.toContain('a@b.com');
  });

  it('AC10 (3.9): deleting removes answers and files at once, clears the cookie, and the old key opens nothing', async () => {
    const b = browser();
    const started = await b.start({ description: 'Delete me' }).expect(201);
    const oldCookie = b.cookie!;
    await addFile(started.body.id);
    const res = await b.remove().expect(200);
    expect(setCookieOf(res)).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect(await prisma.taskDraft.findUnique({ where: { id: started.body.id } })).toBeNull();
    expect(await prisma.taskDraftFile.count({ where: { draftId: started.body.id } })).toBe(0);
    expect(fs.existsSync(path.join(storageRoot, 'task-drafts', started.body.id))).toBe(false);
    const again = await request(app.getHttpServer())
      .get('/api/v1/task-drafts/current')
      .set('Cookie', oldCookie)
      .expect(200);
    expect(again.body).toEqual({ draft: null });
  });

  it('AC11 (3.10): if any field fails, nothing is saved, and every wrong field is listed', async () => {
    const b = browser();
    await b.start({ category: 'writing', description: 'All or nothing' }).expect(201);
    const res = await b
      .patch({
        extraNotes: 'should not be saved',
        urgency: 'soon',
        customDate: '2027-02-30',
        answers: { tone: 'Angry' },
      })
      .expect(400);
    expect(res.body).toMatchObject({
      success: false,
      statusCode: 400,
      message: 'Some fields are not valid',
    });
    expect(res.body.errors).toEqual(
      expect.arrayContaining([
        { field: 'urgency', reason: expect.any(String) },
        { field: 'customDate', reason: 'must be a real date written as YYYY-MM-DD' },
        { field: 'answers.tone', reason: expect.stringContaining('must be one of') },
      ]),
    );
    const { draft } = (await b.get()).body;
    expect(draft.extraNotes).toBeNull();
  });

  it('AC12 (3.11): two tabs answering different questions keep both; the same field keeps the last save', async () => {
    const b = browser();
    await b.start({ category: 'writing' }).expect(201);
    const tab = () =>
      request(app.getHttpServer()).patch('/api/v1/task-drafts/current').set('Cookie', b.cookie!);
    await Promise.all([
      tab().send({ answers: { tone: 'Formal' } }),
      tab().send({ answers: { audience: 'Founders' } }),
      tab().send({ extraNotes: 'From tab 3' }),
      tab().send({ urgency: 'express' }),
    ]);
    let { draft } = (await b.get()).body;
    expect(draft).toMatchObject({
      answers: { tone: 'Formal', audience: 'Founders' },
      extraNotes: 'From tab 3',
      urgency: 'express',
    });
    await tab()
      .send({ answers: { tone: 'Playful' } })
      .expect(200);
    await tab()
      .send({ answers: { tone: 'Technical' } })
      .expect(200);
    ({ draft } = (await b.get()).body);
    expect(draft.answers).toEqual({ tone: 'Technical', audience: 'Founders' });
  });

  it('AC13 (3.12): if the save fails, the answer is an error and the last saved version is unchanged', async () => {
    const b = browser();
    await b.start({ description: 'Before the failure' }).expect(201);
    const spy = jest
      .spyOn(prisma, '$transaction')
      .mockRejectedValueOnce(new Error('database went away'));
    const res = await b.patch({ description: 'After the failure' }).expect(500);
    spy.mockRestore();
    expect(res.body.message).toBe('save failed');
    expect(JSON.stringify(res.body)).not.toContain('database went away');
    expect((await b.get()).body.draft.description).toBe('Before the failure');
  });

  it('AC14 (3.13): changing or deleting a submitted draft gives 409', async () => {
    const b = browser();
    const started = await b.start({ description: 'Submitted already' }).expect(201);
    await prisma.taskDraft.update({
      where: { id: started.body.id },
      data: { submittedAt: new Date() },
    });
    const change = await b.patch({ extraNotes: 'late' }).expect(409);
    expect(change.body.message).toBe('this draft has already been submitted');
    const del = await b.remove().expect(409);
    expect(del.body.message).toBe('this draft has already been submitted');
  });

  it('1.5: no draft to change or delete gives 404 "draft not found"', async () => {
    const res = await browser().patch({ extraNotes: 'x' }).expect(404);
    expect(res.body.message).toBe('draft not found');
    await browser().remove().expect(404);
  });

  it('AC16 (4.3): ticking the agreement stores the time and versions; unticking removes them', async () => {
    const b = browser();
    const started = await b.start({ description: 'Agreement' }).expect(201);
    const ticked = await b
      .patch({
        agreement: {
          accepted: true,
          termsVersion: 'tos-2026-12',
          refundPolicyVersion: 'refund-2026-12',
        },
      })
      .expect(200);
    expect(ticked.body.agreement).toMatchObject({
      accepted: true,
      termsVersion: 'tos-2026-12',
      refundPolicyVersion: 'refund-2026-12',
    });
    expect(new Date(ticked.body.agreement.acceptedAt).getTime()).toBeGreaterThan(
      Date.now() - 60_000,
    );
    const unticked = await b.patch({ agreement: { accepted: false } }).expect(200);
    expect(unticked.body.agreement).toEqual({
      accepted: false,
      acceptedAt: null,
      termsVersion: null,
      refundPolicyVersion: null,
    });
    const row = await prisma.taskDraft.findUniqueOrThrow({ where: { id: started.body.id } });
    expect(row.termsAcceptedAt).toBeNull();
  });

  it('AC17 (4.4): no answer shows a price or surcharge for urgency', async () => {
    const b = browser();
    await b.start({ description: 'Urgent please' }).expect(201);
    for (const urgency of ['standard', 'express', 'urgent']) {
      const text = JSON.stringify((await b.patch({ urgency }).expect(200)).body).toLowerCase();
      expect(text).not.toMatch(/price|surcharge|amount|fee|cost|budget/);
    }
  });

  it('AC18 (8.3, 2.3): saving counts as a change and refreshes the cookie; opening does neither', async () => {
    const b = browser();
    const started = await b.start({ description: 'Change tracking' }).expect(201);
    const t0 = (await prisma.taskDraft.findUniqueOrThrow({ where: { id: started.body.id } }))
      .lastChangedAt;

    await new Promise((r) => setTimeout(r, 20));
    const opened = await b.get().expect(200);
    expect(setCookieOf(opened)).toBeUndefined();
    const t1 = (await prisma.taskDraft.findUniqueOrThrow({ where: { id: started.body.id } }))
      .lastChangedAt;
    expect(t1.getTime()).toBe(t0.getTime());

    const saved = await b.patch({ extraNotes: 'changed' }).expect(200);
    expect(setCookieOf(saved)).toMatch(/Max-Age=604800/);
    const t2 = (await prisma.taskDraft.findUniqueOrThrow({ where: { id: started.body.id } }))
      .lastChangedAt;
    expect(t2.getTime()).toBeGreaterThan(t1.getTime());
  });
});

d('task drafts API: start limit (AD-5, e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    app = await buildApp();
  });
  afterAll(async () => app?.close());

  it('AC15 (3.14): one network address can start 20 drafts an hour; the 21st gets 429', async () => {
    for (let i = 0; i < 20; i++) {
      await request(app.getHttpServer())
        .post('/api/v1/task-drafts')
        .send({ description: `Draft ${i}` })
        .expect(201);
    }
    const res = await request(app.getHttpServer())
      .post('/api/v1/task-drafts')
      .send({ description: 'One too many' });
    expect(res.status).toBe(429);
    expect(res.body.message.toLowerCase()).toContain('too many requests');
    // Reading and changing are not limited by this rule.
    await request(app.getHttpServer()).get('/api/v1/task-drafts/current').expect(200);
  });
});
