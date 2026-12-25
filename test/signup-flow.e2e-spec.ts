/**
 * New client signup from the last step of the task form, against a REAL Postgres:
 * request-code -> verify-code -> register (no password) -> upload a file -> create the task.
 * Runs only when TEST_DATABASE_URL points at a disposable, migrated database.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import request from 'supertest';
import { PrismaService } from '../src/database/prisma/prisma.service';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

d('email-code signup and first task (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let storageRoot: string;
  const code = '482913';
  const email = `signup-${Date.now()}@example.com`;
  const phoneE164 = `+9198${String(Date.now()).slice(-8)}`;
  const form = {
    email,
    fullName: 'Jane Doe',
    phoneE164,
    dateOfBirth: '1998-04-02',
    segment: 'BUSINESS',
    businessName: 'Acme',
    acquisitionSource: 'Google',
    notOnWhatsapp: true,
  };
  /** The task the form sends to POST /projects. */
  const task = {
    category: 'writing',
    description: 'Write a blog about solar panels for homes. It is for first-time buyers.',
    answers: { writingKind: 'Blog or article', audience: 'Home owners', tone: 'Conversational' },
    timing: 'custom',
    customDate: '2099-06-15',
    timeZone: 'America/New_York',
    agreement: { accepted: true, termsVersion: 'tos', refundPolicyVersion: 'refund' },
  };
  const post = (path: string, body: object, token?: string) => {
    const req = request(app.getHttpServer()).post(`/api/v1${path}`);
    if (token) req.set('Authorization', `Bearer ${token}`);
    return req.send(body);
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.AUTH_DEV_STATIC_OTP = code;
    storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'signup-storage-'));
    process.env.CHAT_STORAGE_DIR = storageRoot;
    const { AppModule } = await import('../src/app.module');
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: true },
      }),
    );
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app?.close();
    fs.rmSync(storageRoot, { recursive: true, force: true });
  });

  it('signs up a new client with a code, creates the task, and signs in again', async () => {
    // Not verified yet: no account.
    await post('/auth/register', form).expect(400);
    // A task cannot be created without a sign-in, so it cannot make an account without a code.
    await post('/projects', task).expect(401);
    expect(await prisma.user.count({ where: { email } })).toBe(0);

    await post('/auth/request-code', { email, purpose: 'LOGIN' }).expect(200);
    await post('/auth/verify-code', { email, code: '000000', purpose: 'LOGIN' }).expect(400);

    const verified = await post('/auth/verify-code', {
      email,
      code,
      purpose: 'LOGIN',
    }).expect(200);
    expect(verified.body).toMatchObject({ verified: true, userExists: false });
    expect(verified.body.accessToken).toBeUndefined();

    const created = await post('/auth/register', form).expect(201);
    expect(created.body.user).toMatchObject({ email, role: 'CLIENT', fullName: 'Jane Doe' });
    // Every field on the form is stored.
    const saved = await prisma.user.findUniqueOrThrow({
      where: { email },
      include: { clientProfile: true },
    });
    expect(saved).toMatchObject({
      fullName: 'Jane Doe',
      phoneE164,
      dateOfBirth: new Date('1998-04-02'),
      clientProfile: {
        segment: 'BUSINESS',
        businessName: 'Acme',
        acquisitionSource: 'Google',
        whatsappOptIn: false,
      },
    });
    expect(JSON.stringify(created.body)).not.toContain('passwordHash');

    // The new account uploads a file and creates its first task.
    const { accessToken, refreshToken } = created.body;
    const file = await request(app.getHttpServer())
      .post('/api/v1/projects/files')
      .set('Authorization', `Bearer ${accessToken}`)
      .attach('file', Buffer.from('%PDF-1.7 the brief'), 'brief.pdf')
      .expect(201);
    const first = await post('/projects', { ...task, fileIds: [file.body.id] }, accessToken).expect(
      201,
    );
    const row = await prisma.project.findUniqueOrThrow({
      where: { id: first.body.id },
      include: { attachments: true },
    });
    expect(row).toMatchObject({
      clientId: created.body.user.id,
      status: 'AWAITING_QUOTE',
      outcomeDescription: task.description,
      // The end of 15 June in New York.
      deadlineAt: new Date('2099-06-16T03:59:59.000Z'),
      clientTimeZone: 'America/New_York',
      attachments: [{ fileName: 'brief.pdf' }],
    });
    const mine = await request(app.getHttpServer())
      .get('/api/v1/projects')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);
    expect(JSON.stringify(mine.body)).toContain(first.body.id);

    // After signing out, the old token creates nothing.
    await post('/auth/logout', { refreshToken }).expect(200);
    await post('/projects', task, accessToken).expect(401);
    expect(await prisma.project.count({ where: { clientId: created.body.user.id } })).toBe(1);

    // The same email cannot register twice, and has no password to sign in with.
    await post('/auth/register', form).expect(400);
    await post('/auth/login', { email, password: 'anything' }).expect(401);

    // Returning client: the code signs in.
    await post('/auth/request-code', { email, purpose: 'LOGIN' }).expect(200);
    const back = await post('/auth/verify-code', { email, code, purpose: 'LOGIN' });
    expect(back.body).toMatchObject({ verified: true, userExists: true, user: { email } });
    expect(back.body.accessToken).toBeDefined();
  });

  it('refuses a verification older than 30 minutes and anyone under 18', async () => {
    const other = `old-${Date.now()}@example.com`;
    const consumedAt = new Date(Date.now() - 31 * 60_000);
    const otp = await prisma.otp.create({
      data: { email: other, codeHash: 'x', purpose: 'LOGIN', expiresAt: consumedAt, consumedAt },
    });
    const body = { ...form, email: other, phoneE164: '+919000000001' };
    await post('/auth/register', body).expect(400);

    await prisma.otp.update({ where: { id: otp.id }, data: { consumedAt: new Date() } });
    const dateOfBirth = `${new Date().getFullYear() - 10}-01-01`;
    const res = await post('/auth/register', { ...body, dateOfBirth });
    // 429 would mean the per-minute register limit hid the age check.
    expect(res.status).toBe(400);
    expect(await prisma.user.count({ where: { email: other } })).toBe(0);
  });
});
