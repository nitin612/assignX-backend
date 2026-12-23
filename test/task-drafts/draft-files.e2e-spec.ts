/**
 * AD-6: files on a task draft, through the real app (AppModule, global pipe and error filter
 * as in main.ts) against a REAL Postgres and a temporary storage folder.
 * Runs only when TEST_DATABASE_URL points at a disposable, migrated database.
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
import { hashDraftKey } from '../../src/modules/task-drafts/draft-identity.service';
import { DraftStorageService } from '../../src/modules/task-drafts/draft-storage.service';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;
const API = '/api/v1/task-drafts';
const MB = 1024 * 1024;
const PDF = Buffer.from('%PDF-1.7\nhello');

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

d('task draft files API (AD-6, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let storageRoot: string;

  /** A visitor whose browser holds the key of a fresh draft. */
  const guest = async () => {
    const key = randomBytes(32).toString('base64url');
    const draft = await prisma.taskDraft.create({ data: { keyHash: hashDraftKey(key) } });
    return { draft, cookie: `ax_draft=${key}` };
  };
  const client = async (role: Role = Role.CLIENT, withDraft = true) => {
    const user = await prisma.user.create({
      data: { email: `ad6-${randomBytes(6).toString('hex')}@test.dev`, role },
    });
    const token = await app
      .get(JwtService)
      .signAsync({ sub: user.id, email: user.email, role }, { secret: process.env.JWT_SECRET });
    const draft = withDraft ? await prisma.taskDraft.create({ data: { clientId: user.id } }) : null;
    return { user, draft, auth: `Bearer ${token}` };
  };
  const upload = (cookie: string, name: string, content: Buffer) =>
    request(app.getHttpServer())
      .post(`${API}/current/files`)
      .set('Cookie', cookie)
      .attach('file', content, name);
  /** Files already on a draft, without sending bytes (for the limit tests). */
  const seedFiles = (draftId: string, sizes: number[]) =>
    prisma.taskDraftFile.createMany({
      data: sizes.map((sizeBytes, i) => ({
        draftId,
        fileName: `seed-${i}.pdf`,
        fileType: 'application/pdf',
        sizeBytes,
        storageKey: `task-drafts/${draftId}/${randomBytes(8).toString('hex')}.pdf`,
      })),
    });
  const stored = (draftId: string) => {
    const dir = path.join(storageRoot, 'task-drafts', draftId);
    return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ad6-storage-'));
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

  it('AC1 (6.1): a guest adds a file to their draft at any step', async () => {
    const { draft, cookie } = await guest();
    await prisma.taskDraft.update({ where: { id: draft.id }, data: { step: 5 } });
    const res = await upload(cookie, 'brief.pdf', PDF).expect(201);
    expect(res.body).toEqual({
      id: expect.any(String),
      name: 'brief.pdf',
      type: 'application/pdf',
      sizeBytes: PDF.length,
      addedAt: expect.any(String),
    });
    expect(stored(draft.id)).toHaveLength(1);
  });

  it('AC1 (1.1): a signed-in client adds a file; a doer gets "access denied"; no draft gives 404', async () => {
    const c = await client();
    await request(app.getHttpServer())
      .post(`${API}/current/files`)
      .set('Authorization', c.auth)
      .attach('file', PDF, 'a.pdf')
      .expect(201);
    const doer = await client(Role.DOER, false);
    const denied = await request(app.getHttpServer())
      .post(`${API}/current/files`)
      .set('Authorization', doer.auth)
      .attach('file', PDF, 'a.pdf')
      .expect(403);
    expect(denied.body.message).toBe('access denied');
    const none = await upload(
      'ax_draft=' + randomBytes(32).toString('base64url'),
      'a.pdf',
      PDF,
    ).expect(404);
    expect(none.body.message).toBe('draft not found');
    await request(app.getHttpServer())
      .post(`${API}/current/files`)
      .attach('file', PDF, 'a.pdf')
      .expect(404);
  });

  it('AC2, AC9 (6.2, 6.9): the 9th file is refused with the reason and the 8 are kept', async () => {
    const { draft, cookie } = await guest();
    for (let i = 0; i < 8; i++) await upload(cookie, `f${i}.pdf`, PDF).expect(201);
    const res = await upload(cookie, 'ninth.pdf', PDF).expect(400);
    expect(res.body.message).toBe('a draft can hold at most 8 files');
    expect(await prisma.taskDraftFile.count({ where: { draftId: draft.id } })).toBe(8);
    expect(stored(draft.id)).toHaveLength(8);
  });

  it('AC2 (6.2): a file of exactly 25 MB is accepted; one byte more is refused', async () => {
    const { draft, cookie } = await guest();
    const big = Buffer.alloc(25 * MB, 0x41);
    big.write('%PDF', 0);
    await upload(cookie, 'big.pdf', big).expect(201);
    const res = await upload(cookie, 'bigger.pdf', Buffer.concat([big, Buffer.from('x')])).expect(
      400,
    );
    expect(res.body.message).toBe('a file can be at most 25 MB');
    expect(await prisma.taskDraftFile.count({ where: { draftId: draft.id } })).toBe(1);
  });

  it('AC2, AC9 (6.2, 6.9): files together can be at most 100 MB', async () => {
    const { draft, cookie } = await guest();
    await seedFiles(draft.id, [25 * MB, 25 * MB, 25 * MB, 25 * MB - 20]);
    await upload(cookie, 'fits.txt', Buffer.alloc(20, 0x61)).expect(201);
    const res = await upload(cookie, 'one-more.txt', Buffer.from('a')).expect(400);
    expect(res.body.message).toBe('the files on a draft can be at most 100 MB together');
    expect(await prisma.taskDraftFile.count({ where: { draftId: draft.id } })).toBe(5);
  });

  it('AC3, AC9 (6.3, 6.9): a type not on the list is refused and existing files are kept', async () => {
    const { draft, cookie } = await guest();
    await upload(cookie, 'keep.pdf', PDF).expect(201);
    for (const name of ['virus.exe', 'page.html', 'run.sh', 'noextension']) {
      const res = await upload(cookie, name, Buffer.from('hello')).expect(400);
      expect(res.body.message).toBe('not a supported file type');
    }
    await upload(cookie, 'photo.JPG', Buffer.from([0xff, 0xd8, 0xff, 0xe0])).expect(201);
    expect(await prisma.taskDraftFile.count({ where: { draftId: draft.id } })).toBe(2);
  });

  it('AC10 (6.10): an empty file, a web page or a program renamed to an accepted type is refused', async () => {
    const { draft, cookie } = await guest();
    const cases: [string, Buffer][] = [
      ['empty.pdf', Buffer.alloc(0)],
      ['invoice.pdf', Buffer.from('<!DOCTYPE html><script>steal()</script>')],
      ['notes.txt', Buffer.from('<?php system($_GET["c"]);')],
      ['photo.png', Buffer.from('MZ\x90\x00\x03')],
      ['song.mp3', Buffer.from([0x7f, 0x45, 0x4c, 0x46])],
    ];
    for (const [name, content] of cases) {
      const res = await upload(cookie, name, content).expect(400);
      expect(res.body.message).toBe('not a supported file type');
    }
    expect(await prisma.taskDraftFile.count({ where: { draftId: draft.id } })).toBe(0);
    expect(stored(draft.id)).toHaveLength(0);
  });

  it("AC4 (6.4): the list shows each file's name, type, size and time added, oldest first", async () => {
    const { cookie } = await guest();
    await upload(cookie, 'one.pdf', PDF).expect(201);
    await upload(cookie, 'two.csv', Buffer.from('a,b\n1,2')).expect(201);
    const res = await request(app.getHttpServer())
      .get(`${API}/current/files`)
      .set('Cookie', cookie)
      .expect(200);
    expect(
      res.body.map((f: { name: string; type: string; sizeBytes: number }) => [
        f.name,
        f.type,
        f.sizeBytes,
      ]),
    ).toEqual([
      ['one.pdf', 'application/pdf', PDF.length],
      ['two.csv', 'text/csv', 7],
    ]);
    expect(JSON.stringify(res.body)).not.toContain('task-drafts/'); // storage place never shown
  });

  it('AC5, AC7 (6.5, 6.7): a person downloads their file as an attachment, byte for byte', async () => {
    const { cookie } = await guest();
    const content = Buffer.concat([Buffer.from('%PDF-1.7\n'), randomBytes(5000)]);
    const added = await upload(cookie, 'शादी का brief.pdf', content).expect(201);
    expect(added.body.name).toBe('शादी का brief.pdf');
    const link = await request(app.getHttpServer())
      .post(`${API}/current/files/${added.body.id}/link`)
      .set('Cookie', cookie)
      .expect(200);
    expect(link.body.url).toMatch(/^\/api\/v1\/task-drafts\/files\/download\?token=/);
    const file = await request(app.getHttpServer())
      .get(link.body.url)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(Buffer.compare(file.body as Buffer, content)).toBe(0);
    expect(file.headers['content-disposition']).toMatch(/^attachment; filename=/);
    expect(file.headers['content-disposition']).toContain("filename*=UTF-8''");
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(file.headers['content-security-policy']).toContain('sandbox');
    expect(file.headers['content-type']).toContain('application/pdf');
  });

  it('AC7 (6.7): even an SVG is sent as an attachment inside a sandbox', async () => {
    const { cookie } = await guest();
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    const added = await upload(cookie, 'logo.svg', svg).expect(201);
    const link = await request(app.getHttpServer())
      .post(`${API}/current/files/${added.body.id}/link`)
      .set('Cookie', cookie);
    const file = await request(app.getHttpServer()).get(link.body.url).expect(200);
    expect(file.headers['content-disposition']).toMatch(/^attachment/);
    expect(file.headers['content-security-policy']).toContain('sandbox');
  });

  it('AC5 (6.5): removing a file deletes it from the list and from storage', async () => {
    const { draft, cookie } = await guest();
    const added = await upload(cookie, 'gone.pdf', PDF).expect(201);
    await upload(cookie, 'stays.pdf', PDF).expect(201);
    expect(stored(draft.id)).toHaveLength(2);
    await request(app.getHttpServer())
      .delete(`${API}/current/files/${added.body.id}`)
      .set('Cookie', cookie)
      .expect(200, { deleted: true });
    expect(stored(draft.id)).toHaveLength(1);
    const list = await request(app.getHttpServer())
      .get(`${API}/current/files`)
      .set('Cookie', cookie);
    expect(list.body.map((f: { name: string }) => f.name)).toEqual(['stays.pdf']);
    await request(app.getHttpServer())
      .delete(`${API}/current/files/${added.body.id}`)
      .set('Cookie', cookie)
      .expect(404);
  });

  it("1.2: nobody can link, download or remove another person's file by its id", async () => {
    const owner = await guest();
    const other = await guest();
    const added = await upload(owner.cookie, 'private.pdf', PDF).expect(201);
    const attempts = [
      () => request(app.getHttpServer()).post(`${API}/current/files/${added.body.id}/link`),
      () => request(app.getHttpServer()).delete(`${API}/current/files/${added.body.id}`),
    ];
    for (const attempt of attempts) {
      const res = await attempt().set('Cookie', other.cookie).expect(404);
      expect(res.body.message).toBe('file not found');
    }
    await request(app.getHttpServer())
      .post(`${API}/current/files/not-a-uuid/link`)
      .set('Cookie', owner.cookie)
      .expect(404);
    expect(stored(owner.draft.id)).toHaveLength(1);
  });

  it('AC6 (6.6): there is no public address, and a link stops working after 15 minutes', async () => {
    const { draft, cookie } = await guest();
    const added = await upload(cookie, 'secret.pdf', PDF).expect(201);
    const row = await prisma.taskDraftFile.findUniqueOrThrow({ where: { id: added.body.id } });
    await request(app.getHttpServer()).get(`/${row.storageKey}`).expect(404);
    await request(app.getHttpServer())
      .get(`/uploads/${path.basename(row.storageKey)}`)
      .expect(404);
    await request(app.getHttpServer()).get(`${API}/files/download`).expect(404);
    await request(app.getHttpServer())
      .get(`${API}/files/download?token=forged.token.here`)
      .expect(404);

    const link = await request(app.getHttpServer())
      .post(`${API}/current/files/${added.body.id}/link`)
      .set('Cookie', cookie);
    const expiresIn = new Date(link.body.expiresAt).getTime() - Date.now();
    expect(expiresIn).toBeGreaterThan(14 * 60 * 1000);
    expect(expiresIn).toBeLessThanOrEqual(15 * 60 * 1000);
    await request(app.getHttpServer()).get(link.body.url).expect(200);

    const later = Date.now() + 15 * 60 * 1000 + 1000;
    jest.spyOn(Date, 'now').mockReturnValue(later);
    const expired = await request(app.getHttpServer()).get(link.body.url).expect(404);
    expect(expired.body.message).toBe('file not found');
    jest.restoreAllMocks();

    // A link to a removed file opens nothing either.
    const link2 = await request(app.getHttpServer())
      .post(`${API}/current/files/${added.body.id}/link`)
      .set('Cookie', cookie);
    await request(app.getHttpServer())
      .delete(`${API}/current/files/${added.body.id}`)
      .set('Cookie', cookie)
      .expect(200);
    await request(app.getHttpServer()).get(link2.body.url).expect(404);
    expect(stored(draft.id)).toHaveLength(0);
  });

  it('AC8 (6.8): a name over 200 characters is shortened to 200, keeping the extension', async () => {
    const { cookie } = await guest();
    const res = await upload(cookie, `${'n'.repeat(260)}.xlsx`, Buffer.from('PK\x03\x04')).expect(
      201,
    );
    expect(res.body.name).toHaveLength(200);
    expect(res.body.name.endsWith('.xlsx')).toBe(true);
  });

  it('AC11 (6.11): if storage fails, the answer says so and no file is left on the draft', async () => {
    const { draft, cookie } = await guest();
    jest.spyOn(app.get(DraftStorageService), 'save').mockRejectedValueOnce(new Error('disk full'));
    const res = await upload(cookie, 'a.pdf', PDF).expect(503);
    expect(res.body.message).toBe('could not save the file, please try again');
    expect(JSON.stringify(res.body)).not.toContain('disk full');
    expect(await prisma.taskDraftFile.count({ where: { draftId: draft.id } })).toBe(0);
  });

  it('AC12 (6.12): 5 uploads at the same moment with room for 1: exactly 1 is kept', async () => {
    const { draft, cookie } = await guest();
    await seedFiles(draft.id, [10, 10, 10, 10, 10, 10, 10]);
    const results = await Promise.all(
      [0, 1, 2, 3, 4].map((i) => upload(cookie, `race-${i}.pdf`, PDF)),
    );
    expect(results.map((r) => r.status).sort()).toEqual([201, 400, 400, 400, 400]);
    expect(await prisma.taskDraftFile.count({ where: { draftId: draft.id } })).toBe(8);
    expect(stored(draft.id)).toHaveLength(1);
  });

  it('AC12 (6.12): 3 uploads at the same moment that only fit 2 under 100 MB: 2 are kept', async () => {
    const { draft, cookie } = await guest();
    await seedFiles(draft.id, [25 * MB, 25 * MB, 25 * MB, 25 * MB - 200]);
    const content = Buffer.alloc(100, 0x61);
    const results = await Promise.all([0, 1, 2].map((i) => upload(cookie, `t${i}.txt`, content)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 201, 400]);
    const sum = await prisma.taskDraftFile.aggregate({
      where: { draftId: draft.id },
      _sum: { sizeBytes: true },
    });
    expect(sum._sum.sizeBytes).toBeLessThanOrEqual(100 * MB);
  });

  it('8.3, 2.3: adding or removing a file is a change: last change time and cookie are refreshed', async () => {
    const { draft, cookie } = await guest();
    const t0 = draft.lastChangedAt.getTime();
    await new Promise((r) => setTimeout(r, 20));
    const added = await upload(cookie, 'a.pdf', PDF).expect(201);
    expect(String(added.headers['set-cookie'])).toMatch(/ax_draft=.*Max-Age=604800/);
    const t1 = (
      await prisma.taskDraft.findUniqueOrThrow({ where: { id: draft.id } })
    ).lastChangedAt.getTime();
    expect(t1).toBeGreaterThan(t0);

    const listed = await request(app.getHttpServer())
      .get(`${API}/current/files`)
      .set('Cookie', cookie);
    expect(listed.headers['set-cookie']).toBeUndefined();

    await new Promise((r) => setTimeout(r, 20));
    const removed = await request(app.getHttpServer())
      .delete(`${API}/current/files/${added.body.id}`)
      .set('Cookie', cookie)
      .expect(200);
    expect(String(removed.headers['set-cookie'])).toMatch(/ax_draft=/);
    const t2 = (
      await prisma.taskDraft.findUniqueOrThrow({ where: { id: draft.id } })
    ).lastChangedAt.getTime();
    expect(t2).toBeGreaterThan(t1);
  });

  it('a submitted draft takes no more files', async () => {
    const { draft, cookie } = await guest();
    await prisma.taskDraft.update({ where: { id: draft.id }, data: { submittedAt: new Date() } });
    await upload(cookie, 'late.pdf', PDF).expect(404);
  });

  it('the file routes are documented in Swagger', async () => {
    const { DocumentBuilder, SwaggerModule } = await import('@nestjs/swagger');
    const doc = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    expect(doc.paths[`${API}/current/files`]?.post?.tags).toEqual(['Task draft files']);
    expect(Object.keys(doc.paths[`${API}/current/files`] ?? {}).sort()).toEqual(['get', 'post']);
    expect(doc.paths[`${API}/current/files/{fileId}/link`]?.post).toBeDefined();
    expect(doc.paths[`${API}/current/files/{fileId}`]?.delete).toBeDefined();
    expect(doc.paths[`${API}/files/download`]?.get).toBeDefined();
  });
});

d('task draft files API: upload limit (AD-6, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let storageRoot: string;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ad6-limit-'));
    process.env.CHAT_STORAGE_DIR = storageRoot;
    app = await buildApp();
    prisma = app.get(PrismaService);
  });
  afterAll(async () => {
    fs.rmSync(storageRoot, { recursive: true, force: true });
    await app?.close();
  });

  it('AC13 (6.13): one network address can upload 60 files an hour; the 61st gets 429', async () => {
    const keys = Array.from({ length: 8 }, () => randomBytes(32).toString('base64url'));
    for (const key of keys) await prisma.taskDraft.create({ data: { keyHash: hashDraftKey(key) } });
    let accepted = 0;
    for (let i = 0; i < 60; i++) {
      const res = await request(app.getHttpServer())
        .post(`${API}/current/files`)
        .set('Cookie', `ax_draft=${keys[i % 8]}`)
        .attach('file', PDF, `f${i}.pdf`);
      expect([201, 400]).toContain(res.status);
      if (res.status === 201) accepted++;
    }
    expect(accepted).toBe(60);
    const res = await request(app.getHttpServer())
      .post(`${API}/current/files`)
      .set('Cookie', `ax_draft=${keys[0]}`)
      .attach('file', PDF, 'one-too-many.pdf');
    expect(res.status).toBe(429);
    await request(app.getHttpServer())
      .get(`${API}/current/files`)
      .set('Cookie', `ax_draft=${keys[0]}`)
      .expect(200);
  });
});
