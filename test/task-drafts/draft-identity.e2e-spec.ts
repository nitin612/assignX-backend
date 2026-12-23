/**
 * AD-4: recognising the same visitor, against a REAL Postgres and real HTTP requests.
 * A small probe controller uses DraftAccessGuard, @DraftContext and DraftIdentityService
 * exactly as the AD-5/6/7 controllers will. Runs only when TEST_DATABASE_URL points at a
 * disposable, migrated database.
 */
import {
  Controller,
  Get,
  INestApplication,
  Logger,
  NotFoundException,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { Role } from '@prisma/client';
import cookieParser from 'cookie-parser';
import type { Response } from 'express';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import request from 'supertest';
import configuration from '../../src/config/configuration';
import { PrismaModule } from '../../src/database/prisma/prisma.module';
import { PrismaService } from '../../src/database/prisma/prisma.service';
import { AuthModule } from '../../src/modules/auth/auth.module';
import { DraftAccessGuard } from '../../src/modules/task-drafts/draft-access.guard';
import {
  DraftContext,
  DraftRequestContext,
} from '../../src/modules/task-drafts/draft-context.decorator';
import {
  DRAFT_COOKIE_NAME,
  DraftIdentityService,
} from '../../src/modules/task-drafts/draft-identity.service';
import { DraftStorageService } from '../../src/modules/task-drafts/draft-storage.service';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

const SECRET_DESCRIPTION = 'Please write my dissertation on urban composting, phone 98765 43210';

@Controller('probe')
@UseGuards(DraftAccessGuard)
class ProbeController {
  constructor(
    private readonly identity: DraftIdentityService,
    private readonly prisma: PrismaService,
  ) {}

  /** Starts a guest draft the way AD-5 will. */
  @Post('start')
  async start(@Res({ passthrough: true }) res: Response) {
    const { keyHash } = this.identity.issueKey(res);
    const draft = await this.prisma.taskDraft.create({
      data: { keyHash, description: SECRET_DESCRIPTION },
    });
    return { id: draft.id };
  }

  @Get('current')
  async current(@DraftContext() ctx: DraftRequestContext) {
    const draft = await this.identity.findCurrent(ctx);
    if (!draft) throw new NotFoundException('draft not found');
    return { id: draft.id, clientId: draft.clientId };
  }
}

d('recognising the same visitor (AD-4, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let jwt: JwtService;
  let storageRoot: string;
  const logs: string[] = [];
  const u = () => `ad4-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

  const tokenFor = async (role: Role) => {
    const user = await prisma.user.create({ data: { email: `${u()}@test.dev`, role } });
    const token = await jwt.signAsync(
      { sub: user.id, email: user.email, role },
      { secret: process.env.JWT_SECRET },
    );
    return { user, token };
  };
  const http = () => request(app.getHttpServer());
  const cookieOf = (res: request.Response) => {
    const header = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
    return header.find((c) => c.startsWith(`${DRAFT_COOKIE_NAME}=`))!;
  };
  const keyOf = (setCookie: string) => setCookie.split(';')[0].split('=')[1];
  const startGuest = async () => {
    const res = await http().post('/api/v1/probe/start').expect(201);
    const setCookie = cookieOf(res);
    return {
      id: res.body.id as string,
      setCookie,
      cookie: `${DRAFT_COOKIE_NAME}=${keyOf(setCookie)}`,
    };
  };
  const current = (opts: { cookie?: string; token?: string } = {}) => {
    const req = http().get('/api/v1/probe/current');
    if (opts.cookie) req.set('Cookie', opts.cookie);
    if (opts.token) req.set('Authorization', `Bearer ${opts.token}`);
    return req;
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ad4-storage-'));
    process.env.CHAT_STORAGE_DIR = storageRoot;
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
        PrismaModule,
        AuthModule,
      ],
      controllers: [ProbeController],
      providers: [DraftAccessGuard, DraftIdentityService, DraftStorageService],
    }).compile();
    app = module.createNestApplication();
    app.use(cookieParser());
    app.setGlobalPrefix('api/v1');
    await app.init();
    prisma = app.get(PrismaService);
    jwt = app.get(JwtService);
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
        logs.push(args.map(String).join(' '));
      });
    }
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    fs.rmSync(storageRoot, { recursive: true, force: true });
    await app?.close();
  });

  it('AC3 / AC5 (2.1, 2.3): starting a draft sets an HttpOnly cookie of 32 random bytes that lasts 7 days', async () => {
    const { setCookie } = await startGuest();
    expect(Buffer.from(keyOf(setCookie), 'base64url')).toHaveLength(32);
    expect(setCookie).toMatch(/; HttpOnly/);
    expect(setCookie).toMatch(/; SameSite=Lax/);
    expect(setCookie).toMatch(/; Path=\/api\/v1/);
    expect(setCookie).toMatch(/Max-Age=604800/);
  });

  it('AC6 (2.4): the database holds only the SHA-256 of the key, in no column the raw key', async () => {
    const { id, setCookie } = await startGuest();
    const key = keyOf(setCookie);
    const row = await prisma.taskDraft.findUniqueOrThrow({ where: { id } });
    expect(row.keyHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain(key);
    const pattern = `%${key}%`;
    const raw = await prisma.$queryRaw<{ found: number }[]>`
      SELECT count(*)::int AS found FROM task_drafts WHERE task_drafts::text LIKE ${pattern}`;
    expect(raw[0].found).toBe(0);
  });

  it('AC4 (2.2): a guest draft opens with its key, and never with name, email, phone or IP', async () => {
    const { id, cookie } = await startGuest();
    const ok = await current({ cookie }).expect(200);
    expect(ok.body).toEqual({ id, clientId: null });
    await http()
      .get(`/api/v1/probe/current?email=a@b.com&phone=98765&name=Asha&draftId=${id}`)
      .set('X-Forwarded-For', '1.2.3.4')
      .expect(404);
  });

  it('AC11 / AC12 (2.9, 2.10): no cookie, a key that matches nothing, or a broken cookie all mean "no draft", not an error', async () => {
    const none = await current().expect(404);
    expect(none.body.message).toBe('draft not found');
    const unknownKey = Buffer.alloc(32, 7).toString('base64url');
    await current({ cookie: `${DRAFT_COOKIE_NAME}=${unknownKey}` }).expect(404);
    await current({ cookie: `${DRAFT_COOKIE_NAME}=not-a-key` }).expect(404);
  });

  it('AC1 (1.4): doer, QQD, supervisor, support and admin get "access denied"; client and founder are allowed', async () => {
    const { cookie } = await startGuest();
    for (const role of [Role.DOER, Role.QQD, Role.SUPERVISOR, Role.SUPPORT, Role.ADMIN]) {
      const { token } = await tokenFor(role);
      const res = await current({ cookie, token }).expect(403);
      expect(res.body.message).toBe('access denied');
    }
    for (const role of [Role.CLIENT, Role.FOUNDER]) {
      const { token } = await tokenFor(role);
      await current({ token }).expect(404); // allowed in, has no draft yet
    }
  });

  it('a missing or invalid sign-in token continues as a guest', async () => {
    const { id, cookie } = await startGuest();
    const res = await current({ cookie, token: 'not.a.real.token' }).expect(200);
    expect(res.body).toEqual({ id, clientId: null });
  });

  it('a suspended account is not treated as signed in', async () => {
    const { user, token } = await tokenFor(Role.ADMIN);
    await prisma.user.update({ where: { id: user.id }, data: { status: 'SUSPENDED' } });
    await current({ token }).expect(404); // guest with no draft, not "access denied" as admin
  });

  it('AC7 / AC8 (2.5, 2.6): signing in links the browser draft; then it opens only for that client, on any device', async () => {
    const { id, cookie } = await startGuest();
    const { user, token } = await tokenFor(Role.CLIENT);

    const linked = await current({ cookie, token }).expect(200);
    expect(linked.body).toEqual({ id, clientId: user.id });

    // Another device, signed in, no cookie: same draft.
    await current({ token }).expect(200, { id, clientId: user.id });
    // The key alone no longer opens it.
    await current({ cookie }).expect(404);
  });

  it('AC2 (1.5): another person never reaches the draft, even with its key; the answer is "draft not found"', async () => {
    const { cookie } = await startGuest();
    const owner = await tokenFor(Role.CLIENT);
    await current({ cookie, token: owner.token }).expect(200);

    const other = await tokenFor(Role.CLIENT);
    const res = await current({ cookie, token: other.token }).expect(404);
    expect(res.body.message).toBe('draft not found');
    const founder = await tokenFor(Role.FOUNDER);
    await current({ cookie, token: founder.token }).expect(404);
  });

  it('AC9 / AC10 (2.7, 2.8): linking a newer browser draft keeps it and deletes the older account draft with its files', async () => {
    const { user, token } = await tokenFor(Role.CLIENT);
    const older = await prisma.taskDraft.create({
      data: {
        clientId: user.id,
        lastChangedAt: new Date(Date.now() - 60_000),
        files: {
          create: [
            {
              fileName: 'old.pdf',
              fileType: 'application/pdf',
              sizeBytes: 3,
              storageKey: `task-drafts/${u()}`,
            },
          ],
        },
      },
    });
    const oldFolder = path.join(storageRoot, 'task-drafts', older.id);
    fs.mkdirSync(oldFolder, { recursive: true });
    fs.writeFileSync(path.join(oldFolder, 'a.pdf'), 'old');

    const browser = await startGuest();
    const res = await current({ cookie: browser.cookie, token }).expect(200);
    expect(res.body.id).toBe(browser.id);

    expect(await prisma.taskDraft.findUnique({ where: { id: older.id } })).toBeNull();
    expect(await prisma.taskDraftFile.count({ where: { draftId: older.id } })).toBe(0);
    expect(fs.existsSync(oldFolder)).toBe(false);
    expect(await prisma.taskDraft.count({ where: { clientId: user.id, submittedAt: null } })).toBe(
      1,
    );
  });

  it('AC9 / AC10 (2.7, 2.8): linking an older browser draft keeps the newer account draft', async () => {
    const browser = await startGuest();
    await prisma.taskDraft.update({
      where: { id: browser.id },
      data: { lastChangedAt: new Date(Date.now() - 60_000) },
    });
    const { user, token } = await tokenFor(Role.CLIENT);
    const newer = await prisma.taskDraft.create({ data: { clientId: user.id } });

    const res = await current({ cookie: browser.cookie, token }).expect(200);
    expect(res.body.id).toBe(newer.id);
    expect(await prisma.taskDraft.findUnique({ where: { id: browser.id } })).toBeNull();
    expect(await prisma.taskDraft.count({ where: { clientId: user.id, submittedAt: null } })).toBe(
      1,
    );
  });

  it('AC9 (2.7): the database refuses a second unfinished draft for one account', async () => {
    const { user } = await tokenFor(Role.CLIENT);
    await prisma.taskDraft.create({ data: { clientId: user.id } });
    await expect(prisma.taskDraft.create({ data: { clientId: user.id } })).rejects.toThrow();
  });

  it('a submitted draft is never "the current draft"', async () => {
    const { id, cookie } = await startGuest();
    await prisma.taskDraft.update({ where: { id }, data: { submittedAt: new Date() } });
    await current({ cookie }).expect(404);
  });

  it('AC13 / AC14 (8.6, 8.7): logs name the draft and action, never the key or the description', async () => {
    const before = logs.length;
    const { id, setCookie, cookie } = await startGuest();
    const { token } = await tokenFor(Role.CLIENT);
    await current({ cookie, token }).expect(200);

    const written = logs.slice(before);
    const linkLine = written.map((l) => l).find((l) => l.includes('"action":"link"'));
    expect(JSON.parse(linkLine!)).toMatchObject({
      event: 'task_draft',
      draftId: id,
      action: 'link',
      ok: true,
    });
    const all = logs.join('\n');
    expect(all).not.toContain(keyOf(setCookie));
    expect(all).not.toContain('dissertation');
    expect(all).not.toContain('98765');
  });
});
