/**
 * AD-13: upload, list and download task files, through the real app (AppModule, global pipe,
 * error filter and logging as in main.ts) against a REAL Postgres and a temporary storage folder.
 * Runs only when TEST_DATABASE_URL points at a disposable, migrated database.
 */
import { ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { getStorageToken, ThrottlerStorageService } from '@nestjs/throttler';
import {
  AttachmentKind,
  ChatChannel,
  MessageSenderRole,
  Prisma,
  ProjectStatus,
  Role,
  User,
  UserStatus,
  WorkCategory,
} from '@prisma/client';
import cookieParser from 'cookie-parser';
import { randomBytes, randomUUID } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import request from 'supertest';
import { GlobalExceptionFilter } from '../../src/common/filters/global-exception.filter';
import { LoggingInterceptor } from '../../src/common/interceptors/logging.interceptor';
import { PrismaService } from '../../src/database/prisma/prisma.service';
import { ProjectFilesService } from '../../src/modules/projects/project-files.service';
import { ProjectStorageService } from '../../src/modules/projects/project-storage.service';
import { DRAFT_FILE_TYPES } from '../../src/modules/task-drafts/draft-file-type';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;
const MB = 1024 * 1024;
const PDF = Buffer.from('%PDF-1.7\nthe brief');
const HOUR_MS = 60 * 60 * 1000;
const unique = () => randomBytes(5).toString('hex');
const NOT_VALID = 'Some fields are not valid';

d('task files (AD-13, e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let files: ProjectFilesService;
  let storage: ProjectStorageService;
  let storageRoot: string;
  let users: Record<'other' | 'supervisor' | 'supervisor2' | 'founder' | 'doer', User>;
  let supervisorId: string;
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
  const makeUser = async (role: Role, over: Partial<Prisma.UserCreateInput> = {}) => {
    const user = await prisma.user.create({
      data: { email: `ad13-${role.toLowerCase()}-${unique()}@test.dev`, role, ...over },
    });
    madeUsers.push(user.id);
    return user;
  };
  const upload = (user: User, name = 'brief.pdf', content: Buffer = PDF) =>
    request(server())
      .post('/api/v1/projects/files')
      .set('Authorization', auth(user))
      .attach('file', content, name);
  const uploaded = async (user: User, name?: string, content?: Buffer) =>
    (await upload(user, name, content).expect(201)).body as { id: string; addedAt: string };
  const get = (user: User, p: string) =>
    request(server()).get(`/api/v1/projects/${p}`).set('Authorization', auth(user));
  const draftLink = (user: User, taskId: string, fileId: string) =>
    request(server())
      .post(`/api/v1/tasks/${taskId}/files/${fileId}/link`)
      .set('Authorization', auth(user));
  const download = (link: string) =>
    request(server())
      .get(link)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });
  const makeTask = (
    clientId: string,
    over: Partial<Prisma.ProjectUncheckedCreateInput> = {},
    db: Prisma.TransactionClient = prisma,
  ) =>
    db.project.create({
      data: {
        projectCode: `AX-${randomBytes(4).toString('hex').toUpperCase()}`,
        clientId,
        title: 'Blog about solar panels',
        category: WorkCategory.CONTENT_WRITING,
        outcomeDescription: 'Write a blog about solar panels.',
        status: ProjectStatus.AWAITING_QUOTE,
        ...over,
      },
    });
  /** As AD-14 and AD-16 will do it. */
  const attach = (clientId: string, projectId: string, ids: string[]) =>
    prisma.$transaction(async (tx) => {
      await files.attachUploads(tx, clientId, projectId, ids);
      await files.checkTaskLimits(tx, projectId);
    });
  /** Rows without bytes, for the limits. */
  const seedUploads = async (clientId: string, sizes: number[], createdAt = new Date()) => {
    const data = sizes.map((sizeBytes) => ({
      id: randomUUID(),
      clientId,
      fileName: 'seed.pdf',
      fileType: 'application/pdf',
      sizeBytes,
      storageKey: `task-files/${clientId}/${randomUUID()}.pdf`,
      createdAt,
    }));
    await prisma.taskUpload.createMany({ data });
    return data.map((row) => row.id);
  };
  const stored = (clientId: string) => {
    const dir = path.join(storageRoot, 'task-files', clientId);
    return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  };
  const rows = (clientId: string) => prisma.taskUpload.count({ where: { clientId } });
  const fileIdsProblem = async (work: Promise<unknown>) => {
    const error = await work.then(
      () => {
        throw new Error('was not refused');
      },
      (e) => e,
    );
    expect(error.getStatus?.()).toBe(400);
    expect(error.getResponse()).toEqual({
      message: NOT_VALID,
      errors: [{ field: 'fileIds', reason: expect.any(String) }],
    });
    return error.getResponse().errors[0].reason as string;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ad13-storage-'));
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
    app.useStaticAssets(path.join(process.cwd(), 'uploads'), { prefix: '/uploads/' });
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
    files = app.get(ProjectFilesService);
    storage = app.get(ProjectStorageService);
    users = {
      other: await makeUser(Role.CLIENT),
      supervisor: await makeUser(Role.SUPERVISOR),
      supervisor2: await makeUser(Role.SUPERVISOR),
      founder: await makeUser(Role.FOUNDER),
      doer: await makeUser(Role.DOER),
    };
    supervisorId = (
      await prisma.supervisor.create({
        data: { userId: users.supervisor.id, name: 'S', role: 'Lead', specialization: 'Writing' },
      })
    ).id;
  }, 60_000);

  const clearThrottle = () => {
    const store = app.get<ThrottlerStorageService>(getStorageToken());
    store.storage.clear();
    (store as unknown as { hitExpirations: Map<string, unknown> }).hitExpirations.clear();
  };
  beforeEach(() => {
    logged.length = 0;
    clearThrottle();
  });
  afterEach(() => jest.restoreAllMocks());
  afterAll(async () => {
    if (madeUsers.length > 0) {
      await prisma.project.deleteMany({ where: { clientId: { in: madeUsers } } });
      await prisma.taskDraft.deleteMany({ where: { clientId: { in: madeUsers } } });
      await prisma.supervisor.deleteMany({ where: { id: supervisorId } });
      await prisma.user.deleteMany({ where: { id: { in: madeUsers } } });
    }
    await app?.close();
    fs.rmSync(storageRoot, { recursive: true, force: true });
  });

  it('AC1, AC5: a client uploads one file and gets no address that opens it', async () => {
    const client = await makeUser(Role.CLIENT);
    const res = await upload(client).expect(201);
    expect(res.body).toEqual({
      id: expect.any(String),
      name: 'brief.pdf',
      type: 'application/pdf',
      sizeBytes: PDF.length,
      addedAt: expect.any(String),
    });
    const row = await prisma.taskUpload.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row).toMatchObject({ clientId: client.id, attachedAt: null });
    expect(row.createdAt.toISOString()).toBe(res.body.addedAt);
    expect(row.storageKey).toMatch(new RegExp(`^task-files/${client.id}/[0-9a-f-]{36}\\.pdf$`));
    expect(stored(client.id)).toEqual([path.basename(row.storageKey)]);
    // Work spec 1.6: a founder passes every role check.
    await upload(users.founder).expect(201);
  });

  it('AC1: no sign-in or a suspended account gives 401; staff and doers get "access denied"', async () => {
    const suspended = await makeUser(Role.CLIENT, { status: UserStatus.SUSPENDED });
    await upload(suspended).expect(401);
    await request(server()).post('/api/v1/projects/files').expect(401);
    for (const role of [Role.DOER, Role.SUPERVISOR, Role.QQD, Role.SUPPORT, Role.ADMIN]) {
      const user = await makeUser(role);
      const res = await upload(user).expect(403);
      expect(res.body.message).toMatch(/^access denied/i);
      expect(await rows(user.id)).toBe(0);
      expect(stored(user.id)).toEqual([]);
    }
  });

  it('AC1: two files, no file, another field name or an extra field is refused', async () => {
    const client = await makeUser(Role.CLIENT);
    await upload(client).attach('file', PDF, 'two.pdf').expect(400);
    const post = () =>
      request(server()).post('/api/v1/projects/files').set('Authorization', auth(client));
    expect((await post().expect(400)).body.message).toBe('send the file in the "file" field');
    const wrong = await post().attach('document', PDF, 'a.pdf').expect(400);
    expect(wrong.body.message).toContain('document');
    for (const extra of [
      await post().field('clientId', users.other.id).attach('file', PDF, 'a.pdf'),
      await post().attach('file', PDF, 'a.pdf').field('clientId', users.other.id),
    ]) {
      expect(extra.status).toBe(400);
      expect(extra.body.errors).toEqual([
        { field: 'clientId', reason: 'property clientId should not exist' },
      ]);
    }
    expect(await rows(client.id)).toBe(0);
    expect(stored(client.id)).toEqual([]);
  });

  it('AC2: takes every type a draft takes, up to exactly 25 MB', async () => {
    const client = await makeUser(Role.CLIENT);
    for (const [extension, type] of Object.entries(DRAFT_FILE_TYPES)) {
      const res = await upload(client, `a.${extension.toUpperCase()}`, Buffer.from('data'));
      expect([extension, res.status, res.body.type]).toEqual([extension, 201, type]);
    }
    await upload(client, 'big.pdf', Buffer.concat([PDF], 25 * MB)).expect(201);
  });

  it('AC2: a task holds 8 files and 100 MB, and names 200 characters', async () => {
    const client = await makeUser(Role.CLIENT);
    const long = await upload(client, `${'क'.repeat(250)}.docx`).expect(201);
    expect(long.body.name).toBe(`${'क'.repeat(195)}.docx`);

    const full = await makeTask(client.id);
    const eight = await seedUploads(client.id, Array(8).fill(10));
    await attach(client.id, full.id, eight);
    const [ninth] = await seedUploads(client.id, [10]);
    const TOO_MANY = 'a task can hold at most 8 files';
    expect(await fileIdsProblem(attach(client.id, full.id, [ninth]))).toBe(TOO_MANY);
    const nine = await seedUploads(client.id, Array(9).fill(1));
    const empty = await makeTask(client.id);
    expect(await fileIdsProblem(attach(client.id, empty.id, nine))).toBe(TOO_MANY);

    const heavy = await makeTask(client.id);
    await attach(client.id, heavy.id, await seedUploads(client.id, Array(4).fill(25 * MB)));
    expect(
      await fileIdsProblem(attach(client.id, heavy.id, await seedUploads(client.id, [1]))),
    ).toBe('the files on a task can be at most 100 MB together');
    expect(await prisma.projectAttachment.count({ where: { projectId: heavy.id } })).toBe(4);
    // Nothing from the refused edit is kept: the 9th file can still be used elsewhere.
    await attach(client.id, empty.id, [ninth]);
  });

  it('AC2: two edits at the same moment cannot pass the 8 files together', async () => {
    const client = await makeUser(Role.CLIENT);
    const task = await makeTask(client.id);
    await attach(client.id, task.id, await seedUploads(client.id, Array(7).fill(1)));
    const two = await seedUploads(client.id, [1, 1]);
    let added!: () => void;
    const firstAdded = new Promise<void>((resolve) => (added = resolve));
    const first = prisma.$transaction(async (tx) => {
      await files.attachUploads(tx, client.id, task.id, [two[0]]);
      await files.checkTaskLimits(tx, task.id);
      added();
      await new Promise((resolve) => setTimeout(resolve, 300)); // not committed yet
    });
    await firstAdded;
    expect(await fileIdsProblem(attach(client.id, task.id, [two[1]]))).toBe(
      'a task can hold at most 8 files',
    );
    await first;
    expect(await prisma.projectAttachment.count({ where: { projectId: task.id } })).toBe(8);
  });

  it('AC3, AC6, AC7: names in any language, the list, and a byte-for-byte download', async () => {
    const client = await makeUser(Role.CLIENT);
    const task = await makeTask(client.id, { supervisorId });
    const names = [
      'शादी का वीडियो.pdf',
      'ملخص المشروع.pdf',
      '项目简介 (最终).pdf',
      'café 100%.pdf',
    ];
    const content = Buffer.concat([PDF, randomBytes(70_000)]);
    const added = [];
    for (const name of names) {
      const res = await upload(client, name, content).expect(201);
      expect(res.body.name).toBe(name);
      added.push(res.body);
    }
    await attach(
      client.id,
      task.id,
      added.map((f) => f.id),
    );

    // A file sent in chat, and other kinds, are not in the list and get no link.
    const message = await prisma.message.create({
      data: { projectId: task.id, channel: ChatChannel.CLIENT, senderRole: 'CLIENT', body: 'hi' },
    });
    const hidden = [];
    for (const [kind, messageId] of [
      [AttachmentKind.CHAT, message.id],
      [AttachmentKind.BRIEF, message.id],
      [AttachmentKind.DELIVERABLE, null],
    ] as const) {
      const row = await prisma.projectAttachment.create({
        data: {
          projectId: task.id,
          fileName: 'hidden.pdf',
          fileUrl: '/x',
          fileType: 'application/pdf',
          fileSize: 1,
          kind,
          messageId,
          storageKey: `task-files/${client.id}/${randomUUID()}.pdf`,
        },
      });
      hidden.push(row.id);
    }

    const list = await get(client, `${task.id}/files`).expect(200);
    expect(list.body).toEqual({
      brief: added.map((f) => ({
        id: f.id,
        fileName: f.name,
        mimeType: 'application/pdf',
        sizeBytes: content.length,
        createdAt: f.addedAt,
      })),
      snapshots: [],
      deliverables: [],
      qualityReports: [],
    });
    for (const id of hidden) {
      const res = await get(client, `${task.id}/files/${id}`).expect(404);
      expect(res.body.message).toBe('file not found');
    }

    for (const file of added) {
      const link = await get(client, `${task.projectCode.toLowerCase()}/files/${file.id}`);
      expect(link.status).toBe(200);
      expect(link.headers['cache-control']).toBe('private, no-store');
      expect(Object.keys(link.body).sort()).toEqual(['expiresAt', 'url']);
      expect(link.body.url).toMatch(/^\/api\/v1\/projects\/files\/download\?token=/);
      const res = await download(link.body.url).expect(200);
      expect(Buffer.compare(res.body as Buffer, content)).toBe(0);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-length']).toBe(String(content.length));
      expect(res.headers['content-disposition']).toMatch(/^attachment; filename=/);
      // Names outside Latin-1 are sent encoded, the others as they are.
      const encoded = /filename\*=UTF-8''([^;]+)/.exec(res.headers['content-disposition'])?.[1];
      const plain = /filename="([^"]+)"/.exec(res.headers['content-disposition'])?.[1];
      expect(encoded ? decodeURIComponent(encoded) : plain).toBe(file.name);
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['content-security-policy']).toBe("sandbox; default-src 'none'");
      expect(res.headers['cache-control']).toBe('private, no-store');
    }
  });

  it('AC4, AC9: only own, unused uploads are attached, and a refusal changes nothing', async () => {
    const client = await makeUser(Role.CLIENT);
    const mine = await uploaded(client);
    const theirs = await uploaded(users.other);
    const used = await uploaded(client);
    const first = await makeTask(client.id);
    await attach(client.id, first.id, [used.id]);
    const task = await makeTask(client.id);
    for (const bad of [
      theirs.id,
      used.id,
      randomUUID(),
      'https://example.com/a.pdf',
      `/uploads/${mine.id}.pdf`,
      '',
      `${mine.id}' OR 1=1`,
      null as unknown as string,
    ]) {
      const reason = await fileIdsProblem(attach(client.id, task.id, [mine.id, bad]));
      if (bad) expect(reason).not.toContain(bad); // sent text is never repeated
      expect(reason).toMatch(/one you uploaded that is not on a task yet/);
    }
    await fileIdsProblem(attach(client.id, task.id, 'x' as unknown as string[]));
    // Someone else's task is refused too.
    await expect(attach(users.other.id, task.id, [theirs.id])).rejects.toThrow('task not found');
    expect(await prisma.projectAttachment.count({ where: { projectId: task.id } })).toBe(0);
    for (const id of [mine.id, theirs.id]) {
      const row = await prisma.taskUpload.findUniqueOrThrow({ where: { id } });
      expect(row.attachedAt).toBeNull();
    }

    await attach(client.id, task.id, [mine.id, mine.id.toUpperCase()]); // the same file twice is one
    const upload = await prisma.taskUpload.findUniqueOrThrow({ where: { id: mine.id } });
    expect(upload.attachedAt).not.toBeNull();
    expect(
      await prisma.projectAttachment.findMany({ where: { projectId: task.id } }),
    ).toMatchObject([
      {
        id: mine.id,
        kind: AttachmentKind.BRIEF,
        messageId: null,
        storageKey: upload.storageKey,
        uploadedBy: client.id,
        uploadedByRole: MessageSenderRole.CLIENT,
        fileUrl: `/api/v1/projects/${task.id}/files/${mine.id}`,
      },
    ]);
  });

  it('AC4: the same file attached by several requests at the same moment works once', async () => {
    const client = await makeUser(Role.CLIENT);
    for (let round = 0; round < 5; round++) {
      const ids = await seedUploads(client.id, [1, 1]);
      const tasks = [];
      for (let i = 0; i < 4; i++) tasks.push(await makeTask(client.id));
      const results = await Promise.allSettled(
        tasks.map((task, i) => attach(client.id, task.id, i % 2 ? ids : [...ids].reverse())),
      );
      const refused = results.filter((r) => r.status === 'rejected');
      expect(refused).toHaveLength(3);
      for (const r of refused) await fileIdsProblem(Promise.reject(r.reason));
      expect(await prisma.projectAttachment.count({ where: { id: { in: ids } } })).toBe(2);
    }
  });

  it('AC5: the stored file cannot be reached without a token', async () => {
    const client = await makeUser(Role.CLIENT);
    const file = await uploaded(client);
    const { storageKey } = await prisma.taskUpload.findUniqueOrThrow({ where: { id: file.id } });
    const task = await makeTask(client.id);
    await attach(client.id, task.id, [file.id]);
    for (const p of [
      `/${storageKey}`,
      `/uploads/${storageKey}`,
      `/uploads/${path.basename(storageKey)}`,
      `/uploads/..%2fstorage/${storageKey}`,
      `/storage/${storageKey}`,
    ]) {
      expect((await request(server()).get(p)).status).toBeGreaterThanOrEqual(400);
    }
    expect(path.resolve(storageRoot).startsWith(path.resolve('uploads'))).toBe(false);
    const answers = [
      (await get(client, `${task.id}/files`)).body,
      (await get(client, task.id)).body,
      (await get(client, `${task.id}/files/${file.id}`)).body,
    ];
    for (const body of answers) {
      expect(JSON.stringify(body)).not.toMatch(/task-files|storageKey|fileUrl|uploads/);
    }
    // The address kept in the database needs a sign-in.
    await request(server()).get(`/api/v1/projects/${task.id}/files/${file.id}`).expect(401);
  });

  it('AC7, AC11: a link works for 15 minutes, for one file, and a changed one gives 410', async () => {
    const client = await makeUser(Role.CLIENT);
    const task = await makeTask(client.id);
    const file = await uploaded(client, 'page.svg', Buffer.from('<svg><script>1</script></svg>'));
    const second = await uploaded(client);
    await attach(client.id, task.id, [file.id, second.id]);
    const { body: link } = await get(client, `${task.id}/files/${file.id}`).expect(200);
    const left = new Date(link.expiresAt).getTime() - Date.now();
    expect(left).toBeGreaterThan(14 * 60_000);
    expect(left).toBeLessThanOrEqual(15 * 60_000);
    const svg = await download(link.url).expect(200);
    expect(svg.headers['content-disposition']).toBe('attachment; filename="page.svg"');
    expect(svg.headers['content-security-policy']).toContain('sandbox');

    const expired = async (p: string) => {
      const res = await request(server()).get(p).expect(410);
      expect(res.body.message).toBe('this link has expired');
    };
    const base = '/api/v1/projects/files/download';
    const token = decodeURIComponent(link.url.split('token=')[1]);
    const [head, body, signature] = token.split('.');
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString());
    expect(Object.keys(claims).sort()).toEqual(['exp', 'fileId', 'iat', 'purpose']);
    const bent = (over: object) =>
      Buffer.from(JSON.stringify({ ...claims, ...over })).toString('base64url');
    await expired(base);
    await expired(`${base}?token=`);
    await expired(`${base}?token=a&token=b`);
    await expired(`${link.url}x`);
    await expired(`${base}?token=${head}.${bent({ fileId: second.id })}.${signature}`);
    await expired(`${base}?token=${head}.${bent({ exp: claims.exp + 900 })}.${signature}`);
    await expired(`${base}?token=${auth(client).slice(7)}`);
    // A file link is not a sign-in, and does not open the drafts' download routes.
    await request(server())
      .get(`/api/v1/projects/${task.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
    for (const route of ['tasks', 'task-drafts']) {
      await request(server()).get(`/api/v1/${route}/files/download?token=${token}`).expect(404);
    }

    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now + 14 * 60_000);
    await download(link.url).expect(200);
    clock.mockReturnValue(now + 15 * 60_000 + 1000);
    await expired(link.url);
  });

  it('AC8: too large, wrong type, empty or renamed files are refused, and nothing is kept', async () => {
    const client = await makeUser(Role.CLIENT);
    const TYPE = 'not a supported file type';
    const cases: [string, Buffer, string][] = [
      ['big.pdf', Buffer.concat([PDF], 25 * MB + 1), 'a file can be at most 25 MB'],
      ['empty.pdf', Buffer.alloc(0), TYPE],
      ['page.html', PDF, TYPE],
      ['run.pdf.exe', PDF, TYPE],
      ['noextension', PDF, TYPE],
      ['invoice.pdf', Buffer.from('\n <!DOCTYPE html><script>1</script>'), TYPE],
      ['notes.txt', Buffer.from('<?php system($_GET["c"]);'), TYPE],
      ['script.txt', Buffer.from('#!/bin/sh'), TYPE],
      ['photo.png', Buffer.from('MZ\x90\x00\x03'), TYPE],
      ['song.mp3', Buffer.from([0x7f, 0x45, 0x4c, 0x46]), TYPE],
    ];
    for (const [name, content, reason] of cases) {
      const res = await upload(client, name, content);
      expect([name, res.status, res.body.message]).toEqual([name, 400, reason]);
      expect(res.body.errors).toEqual([{ field: 'file', reason }]);
    }
    expect(await rows(client.id)).toBe(0);
    expect(stored(client.id)).toEqual([]);
  });

  it('a file name can never choose where the file is stored', async () => {
    const client = await makeUser(Role.CLIENT);
    for (const name of ['../../../evil.pdf', '..\\..\\evil.pdf', '/etc/evil.pdf']) {
      const res = await upload(client, name).expect(201);
      expect(res.body.name).toBe('evil.pdf');
    }
    expect(stored(client.id)).toHaveLength(3);
    expect(fs.readdirSync(storageRoot).filter((n) => !n.startsWith('task-'))).toEqual([]);
  });

  it('AC10: if storage or the database fails, 503 and nothing is left behind', async () => {
    const client = await makeUser(Role.CLIENT);
    const folder = path.join(storageRoot, 'task-files', client.id);
    fs.mkdirSync(path.dirname(folder), { recursive: true });
    fs.writeFileSync(folder, 'in the way'); // a real failure of the disk write
    const disk = await upload(client).expect(503);
    expect(disk.body.message).toBe('could not save the file, please try again');
    fs.rmSync(folder);
    expect(await rows(client.id)).toBe(0);

    jest.spyOn(prisma, '$transaction').mockRejectedValueOnce(new Error('connection lost'));
    const database = await upload(client).expect(503);
    expect(database.body.message).toBe('could not save the file, please try again');
    expect(await rows(client.id)).toBe(0);
    expect(stored(client.id)).toEqual([]);
    await upload(client).expect(201);
  });

  it('AC12: the 61st upload in an hour gives 429, for that client only', async () => {
    const client = await makeUser(Role.CLIENT);
    await seedUploads(client.id, [1], new Date(Date.now() - HOUR_MS - 60_000)); // too old to count
    await seedUploads(client.id, Array(59).fill(1), new Date(Date.now() - 30 * 60_000));
    const { id } = await uploaded(client);
    const res = await upload(client).expect(429);
    expect(res.body.message).toBe('too many requests');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(29 * 60);
    expect(Number(res.headers['retry-after'])).toBeLessThanOrEqual(30 * 60);
    expect(stored(client.id)).toHaveLength(1);
    await upload(users.other).expect(201);

    // Adding a file to a task and removing it again does not give the place back.
    const task = await makeTask(client.id);
    await attach(client.id, task.id, [id]);
    await prisma.$transaction((tx) => files.removeFiles(tx, task.id, [id]));
    await upload(client).expect(429);
  });

  it('AC12: 75 uploads at the same moment keep exactly 60', async () => {
    const client = await makeUser(Role.CLIENT);
    const results = await Promise.all(Array.from({ length: 75 }, () => upload(client)));
    const count = (status: number) => results.filter((r) => r.status === status).length;
    expect([count(201), count(429)]).toEqual([60, 15]);
    expect(await rows(client.id)).toBe(60);
    expect(stored(client.id)).toHaveLength(60);
  }, 60_000);

  it('AC13: who can list and open files, on this route and on the drafts route', async () => {
    const client = await makeUser(Role.CLIENT);
    const key = `task-drafts/${randomUUID()}/${randomUUID()}.pdf`;
    const attachment = {
      create: {
        fileName: 'a.pdf',
        fileUrl: '/x',
        fileType: 'application/pdf',
        fileSize: 1,
        storageKey: key,
      },
    };
    const task = await makeTask(client.id, { supervisorId, attachments: attachment });
    const [file] = await prisma.projectAttachment.findMany({ where: { projectId: task.id } });
    const attempts = (user: User) => [
      get(user, `${task.id}/files`),
      get(user, `${task.id}/files/${file.id}`),
      draftLink(user, task.id, file.id),
    ];
    const staff = [await makeUser(Role.QQD), await makeUser(Role.SUPPORT)];
    staff.push(await makeUser(Role.ADMIN), users.founder);
    for (const user of [client, users.supervisor, ...staff]) {
      for (const attempt of attempts(user)) await attempt.expect(200);
    }
    // Another client, and a supervisor who is not assigned: like a task that does not exist.
    for (const user of [users.other, users.supervisor2]) {
      for (const attempt of attempts(user)) {
        expect((await attempt.expect(404)).body.message).toBe('task not found');
      }
    }
    for (const attempt of attempts(users.doer)) {
      expect((await attempt.expect(403)).body.message).toBe('access denied');
    }
    // A task with no supervisor belongs to none of them.
    await prisma.project.update({ where: { id: task.id }, data: { supervisorId: null } });
    for (const attempt of attempts(users.supervisor)) await attempt.expect(404);

    for (const p of [`${randomUUID()}/files`, 'abc/files', `abc/files/${file.id}`]) {
      expect((await get(client, p).expect(404)).body.message).toBe('task not found');
    }
    await request(server()).get(`/api/v1/projects/${task.id}/files`).expect(401);
    // A file of another task, an unknown id and a broken id.
    const otherTask = await makeTask(client.id);
    for (const p of [
      `${otherTask.id}/files/${file.id}`,
      `${task.id}/files/${randomUUID()}`,
      `${task.id}/files/abc`,
    ]) {
      expect((await get(client, p).expect(404)).body.message).toBe('file not found');
    }
  });

  it('AC14: files on a task made from a draft are listed, download and can be removed', async () => {
    const client = await makeUser(Role.CLIENT);
    const drafts = (method: 'post' | 'patch', p: string) =>
      request(server())[method](`/api/v1/task-drafts${p}`).set('Authorization', auth(client));
    await drafts('post', '').send({ category: 'writing' }).expect(201);
    await drafts('patch', '/current')
      .send({
        category: 'writing',
        description: 'Write a 1,500 word blog post about solar panels for homes in Punjab.',
        answers: { writingKind: 'Blog or article', audience: 'Home owners', tone: 'Formal' },
        timing: 'none',
        urgency: 'standard',
        agreement: { accepted: true, termsVersion: 't1', refundPolicyVersion: 'r1' },
      })
      .expect(200);
    await drafts('post', '/current/files').attach('file', PDF, 'मसौदा.pdf').expect(201);
    const task = (await drafts('post', '/current/submit').send({}).expect(201)).body;

    const list = await get(client, `${task.id}/files`).expect(200);
    expect(list.body.brief).toMatchObject([{ fileName: 'मसौदा.pdf', sizeBytes: PDF.length }]);
    const fileId = list.body.brief[0].id as string;
    const { body: link } = await get(client, `${task.id}/files/${fileId}`).expect(200);
    expect(Buffer.compare((await download(link.url).expect(200)).body as Buffer, PDF)).toBe(0);

    // Bytes that disappeared, then a file removed from the task: both "file not found".
    const { storageKey } = await prisma.projectAttachment.findUniqueOrThrow({
      where: { id: fileId },
    });
    expect(storageKey).toMatch(/^task-drafts\//);
    const keys = await prisma.$transaction((tx) => files.removeFiles(tx, task.id, [fileId]));
    expect(keys).toEqual([storageKey]);
    expect((await request(server()).get(link.url).expect(404)).body.message).toBe('file not found');
    expect(fs.existsSync(path.join(storageRoot, storageKey!))).toBe(true); // not before the commit
    expect(await storage.deleteMany(keys)).toEqual([]);
    expect(fs.existsSync(path.join(storageRoot, storageKey!))).toBe(false);
  });

  it('removeFiles removes only files of that task, all or none, and never a chat file', async () => {
    const client = await makeUser(Role.CLIENT);
    const [a, b] = [await uploaded(client), await uploaded(client)];
    const [task, other] = [await makeTask(client.id), await makeTask(client.id)];
    await attach(client.id, task.id, [a.id]);
    await attach(client.id, other.id, [b.id]);
    const chat = await prisma.projectAttachment.create({
      data: {
        projectId: task.id,
        fileName: 'c.pdf',
        fileUrl: '/x',
        fileType: 'application/pdf',
        fileSize: 1,
        kind: AttachmentKind.CHAT,
      },
    });
    const remove = (ids: string[]) =>
      prisma.$transaction((tx) => files.removeFiles(tx, task.id, ids));
    for (const bad of [b.id, chat.id, randomUUID(), 'https://example.com/a.pdf']) {
      await fileIdsProblem(remove([a.id, bad]));
    }
    expect(await prisma.projectAttachment.count({ where: { projectId: task.id } })).toBe(2);
    expect(await remove([])).toEqual([]);
    const { body: link } = await get(client, `${task.id}/files/${a.id}`).expect(200);
    const [key] = await remove([a.id]);
    await storage.deleteMany([key]);
    expect(stored(client.id)).toHaveLength(1);
    await request(server()).get(link.url).expect(404);
    await fileIdsProblem(attach(client.id, task.id, [a.id])); // a removed file cannot come back
  });

  it('a file whose bytes are gone gives 404, with no path in the answer', async () => {
    const client = await makeUser(Role.CLIENT);
    const file = await uploaded(client);
    const task = await makeTask(client.id);
    await attach(client.id, task.id, [file.id]);
    const { body: link } = await get(client, `${task.id}/files/${file.id}`).expect(200);
    fs.rmSync(path.join(storageRoot, 'task-files', client.id), { recursive: true });
    const res = await request(server()).get(link.url).expect(404);
    expect(res.body.message).toBe('file not found');
    expect(JSON.stringify(res.body)).not.toContain(storageRoot);
  });

  it('no file name, content, link or token reaches the logs', async () => {
    const mark = `mark${unique()}`;
    const client = await makeUser(Role.CLIENT);
    const file = await uploaded(client, `${mark}.pdf`, Buffer.from(`%PDF ${mark}`));
    await upload(client, `${mark}.exe`).expect(400);
    jest.spyOn(storage, 'save').mockRejectedValueOnce(new Error('disk'));
    await upload(client, `${mark}.pdf`).expect(503);
    const task = await makeTask(client.id);
    await attach(client.id, task.id, [file.id]);
    await get(client, `${task.id}/files`).expect(200);
    const { body: link } = await get(client, `${task.id}/files/${file.id}`).expect(200);
    await download(link.url).expect(200);
    await request(server()).get(`${link.url}x`).expect(410);
    jest.spyOn(files, 'openByToken').mockRejectedValueOnce(new Error('boom'));
    await request(server()).get(link.url).expect(500);

    const text = logged.join('\n');
    expect(text).toContain('file.upload');
    expect(text).toContain('file.download');
    expect(text).toContain('token=***');
    expect(text).not.toContain(mark);
    for (const part of link.url.split('token=')[1].split('.')) expect(text).not.toContain(part);
    expect(text).not.toContain('task-files/');
  });
});
