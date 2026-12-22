/**
 * New client signup from the last step of the task form, against a REAL Postgres:
 * request-code -> verify-code -> register (no password) -> create the task.
 * Runs only when TEST_DATABASE_URL points at a disposable, migrated database.
 */
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { PrismaService } from '../src/database/prisma/prisma.service';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

d('email-code signup and first task (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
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
  const post = (path: string, body: object, token?: string) => {
    const req = request(app.getHttpServer()).post(`/api/v1${path}`);
    if (token) req.set('Authorization', `Bearer ${token}`);
    return req.send(body);
  };

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    process.env.AUTH_DEV_STATIC_OTP = code;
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

  afterAll(async () => app?.close());

  it('signs up a new client with a code, creates the task, and signs in again', async () => {
    // Not verified yet: no account.
    await post('/auth/register', form).expect(400);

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

    // The body CreateWorkFlow.tsx sends.
    const task = await post(
      '/work/requests',
      {
        outcomeDescription: 'Build a landing page',
        category: 'WEBSITE_DEVELOPMENT',
        title: 'Landing page',
        detailedDescription: 'One page, mobile first',
        timelineType: 'flexible',
        deadlineText: 'No deadline',
      },
      created.body.accessToken,
    ).expect(201);
    const row = await prisma.project.findUniqueOrThrow({ where: { id: task.body.id } });
    expect(row.clientId).toBe(created.body.user.id);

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
