/**
 * AD-19: the 8 /projects requests exist, and the old /work requests and the public uploads/ folder
 * are switched off (work spec 2.1 and 2.2). The old code stays in src/modules/work. It starts the app with the real src/main.ts, because the static
 * folder and the API docs are set up there, against a REAL Postgres.
 * Runs only when TEST_DATABASE_URL points at a disposable, migrated database.
 */
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { NestApplication } from '@nestjs/core';
import { Role } from '@prisma/client';
import { randomBytes, randomUUID } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import request from 'supertest';
import { PrismaService } from '../../src/database/prisma/prisma.service';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;
const API = '/api/v1';
const ID = randomUUID();

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

/** Work spec 2.1: method, path as the API docs write it. */
const PROJECT_REQUESTS: [Method, string][] = [
  ['post', '/projects/files'],
  ['post', '/projects'],
  ['get', '/projects'],
  ['get', '/projects/{idOrCode}'],
  ['patch', '/projects/{id}'],
  ['post', '/projects/{id}/cancel'],
  ['get', '/projects/{id}/files'],
  ['get', '/projects/{id}/files/{fileId}'],
];

/** Work spec 2.2: the nine old requests, switched off. */
const WORK_REQUESTS: [Method, string][] = [
  ['get', '/work/templates'],
  ['get', '/work/categories'],
  ['post', '/work/attachments/upload'],
  ['post', '/work/requests'],
  ['post', '/work/requests/quick'],
  ['get', `/work/requests/${ID}`],
  ['get', '/work/drafts'],
  ['put', `/work/drafts/${ID}`],
  ['delete', `/work/drafts/${ID}`],
];

d('the requests of the work feature (AD-19, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let clientId: string;
  let signIn: string;
  let folder: string;
  const startFolder = process.cwd();

  const call = (method: Method, p: string, auth?: string) => {
    const req = request(app.getHttpServer())[method](`${API}${p}`);
    return auth ? req.set('Authorization', auth) : req;
  };
  /** What Nest answers when no route matches. */
  const routeNotFound = (method: Method, p: string) => `Cannot ${method.toUpperCase()} ${API}${p}`;

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.SWAGGER_ENABLED = 'true';
    process.env.THROTTLE_LIMIT = '100000';
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ad19-'));
    process.env.CHAT_STORAGE_DIR = path.join(folder, 'storage');
    // A server that still has files of the old /work upload.
    fs.mkdirSync(path.join(folder, 'uploads', 'projects'), { recursive: true });
    fs.writeFileSync(path.join(folder, 'uploads', 'projects', 'old.pdf'), '%PDF-1.7 old brief');
    process.chdir(folder);

    // main.ts starts the app by itself: catch it, on a free port.
    const listen = NestApplication.prototype.listen as (port: number) => Promise<unknown>;
    app = await new Promise<INestApplication>((resolve, reject) => {
      jest.spyOn(NestApplication.prototype, 'listen').mockImplementation(async function (
        this: NestApplication,
      ) {
        const server = await listen.call(this, 0);
        resolve(this);
        return server;
      });
      import('../../src/main').catch(reject);
    });

    prisma = app.get(PrismaService);
    const client = await prisma.user.create({
      data: { email: `ad19-${randomBytes(5).toString('hex')}@test.dev`, role: Role.CLIENT },
    });
    clientId = client.id;
    signIn = `Bearer ${app
      .get(JwtService)
      .sign(
        { sub: client.id, email: client.email, role: client.role },
        { secret: process.env.JWT_SECRET, expiresIn: 3600 },
      )}`;
  }, 60_000);

  afterAll(async () => {
    jest.restoreAllMocks();
    if (clientId) await prisma.user.delete({ where: { id: clientId } });
    await app?.close();
    process.chdir(startFolder);
    fs.rmSync(folder, { recursive: true, force: true });
  });

  it.each(PROJECT_REQUESTS)('AC1: %s %s exists', async (method, template) => {
    const p = template.replace(/\{\w+\}/g, ID);
    await call(method, p).expect(401);
    const res = await call(method, p, signIn);
    expect(res.status).toBeLessThan(500);
    expect(res.body.message).not.toBe(routeNotFound(method, p));
  });

  it.each(WORK_REQUESTS)('AC2: %s %s gives 404, signed in or not', async (method, p) => {
    for (const auth of [undefined, signIn]) {
      const res = await call(method, p, auth).expect(404);
      expect(res.body.message).toBe(routeNotFound(method, p));
    }
  });

  it('AC3: a file in the old uploads/ folder does not open by its address, and stays', async () => {
    for (const p of [
      '/uploads/projects/old.pdf',
      '/uploads/projects/../projects/old.pdf',
      '//uploads/projects/old.pdf',
      `${API}/uploads/projects/old.pdf`,
      '/projects/old.pdf',
    ]) {
      await request(app.getHttpServer()).get(p).expect(404);
    }
    expect(fs.existsSync(path.join(folder, 'uploads', 'projects', 'old.pdf'))).toBe(true);
  });

  it('AC4: nothing outside the old module uses it or calls the old requests', () => {
    const root = path.resolve(__dirname, '../..');
    const oldFolder = path.join(root, 'src/modules/work') + path.sep;
    const withoutComments = (code: string) => code.replace(/^\s*\/\/.*$/gm, '');
    const old =
      /Work(Module|Service|Controller)\b|\/work\/work\.|modules\/work['"/]|\/work\/(templates|categories|attachments|requests|drafts)\b/;
    const using = ['src', 'test', 'prisma']
      .flatMap((dir) =>
        (fs.readdirSync(path.join(root, dir), { recursive: true }) as string[]).map((file) =>
          path.join(root, dir, file),
        ),
      )
      .filter((file) => file.endsWith('.ts') && file !== __filename && !file.startsWith(oldFolder))
      .filter((file) => old.test(withoutComments(fs.readFileSync(file, 'utf8'))));
    expect(using).toEqual([]);
  });

  it('AC1, AC6: the API docs show the 8 requests and nothing of /work', async () => {
    await request(app.getHttpServer()).get(`${API}/docs`).expect(200);
    const { body } = await request(app.getHttpServer()).get(`${API}/docs-json`).expect(200);
    for (const [method, p] of PROJECT_REQUESTS) {
      expect(body.paths[`${API}${p}`]).toHaveProperty(method);
    }
    expect(Object.keys(body.paths).filter((p) => p.startsWith(`${API}/work`))).toEqual([]);
    const tags = Object.values(body.paths as Record<string, Record<string, { tags?: string[] }>>)
      .flatMap((methods) => Object.values(methods))
      .flatMap((operation) => operation.tags ?? []);
    expect(tags).not.toContain('Work');
    expect(Object.keys(body.components.schemas)).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/WorkRequest|QuickCreateWork|GuestAuth/)]),
    );
  });
});
