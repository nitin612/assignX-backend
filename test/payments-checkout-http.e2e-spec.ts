/**
 * PAY-07 over HTTP (no database): routes, role guard, validation, the required Idempotency-Key
 * header, response shape and the 10-per-minute rate limit. CheckoutService is mocked; its logic is
 * covered by the unit tests and test/payments-checkout.e2e-spec.ts.
 */
import { ExecutionContext, INestApplication, ValidationPipe } from '@nestjs/common';
import { ThrottlerStorage } from '@nestjs/throttler';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { GlobalExceptionFilter } from '../src/common/filters/global-exception.filter';
import { PrismaService } from '../src/database/prisma/prisma.service';
import { JwtAuthGuard } from '../src/modules/auth/guards/jwt-auth.guard';
import { CheckoutService } from '../src/modules/payments/checkout/checkout.service';

const PROJECT = '11111111-1111-4111-8111-111111111111';
const KEY = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const INTENT = `/api/v1/projects/${PROJECT}/payment-intent`;
const SUMMARY = `/api/v1/projects/${PROJECT}/payment-summary`;

describe('client checkout over HTTP (PAY-07)', () => {
  let app: INestApplication;
  const checkout = {
    getSummary: jest.fn(),
    createPaymentIntent: jest.fn(),
  };

  /** Stands in for JWT verification: the test says who is calling in `x-test-role`. */
  const fakeJwtGuard = {
    canActivate(ctx: ExecutionContext) {
      const req = ctx.switchToHttp().getRequest();
      const role = req.headers['x-test-role'];
      if (!role) return false;
      req.user = { sub: 'client-1', email: 'c@test.dev', role };
      return true;
    },
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({
        $connect: jest.fn().mockResolvedValue(undefined),
        $disconnect: jest.fn().mockResolvedValue(undefined),
      })
      .overrideGuard(JwtAuthGuard)
      .useValue(fakeJwtGuard)
      .overrideProvider(CheckoutService)
      .useValue(checkout)
      .compile();

    app = moduleRef.createNestApplication();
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
  });
  afterAll(async () => app.close());
  beforeEach(() => {
    jest.clearAllMocks();
    // Start every test with an empty rate-limit budget (in-memory store, test only).
    const store = app.get(ThrottlerStorage) as unknown as {
      _storage: Map<string, unknown>;
      hitExpirations: Map<string, unknown>;
    };
    store._storage.clear();
    store.hitExpirations.clear();
  });

  const post = (
    body: unknown = { applyCredits: true },
    key: string | null = KEY,
    role = 'CLIENT',
  ) => {
    const r = request(app.getHttpServer()).post(INTENT).set('x-test-role', role);
    if (key !== null) r.set('Idempotency-Key', key);
    return r.send(body as object);
  };

  describe('GET payment-summary', () => {
    it('returns the service result for a client', async () => {
      checkout.getSummary.mockResolvedValue({ projectId: PROJECT, status: 'AWAITING_PAYMENT' });
      const res = await request(app.getHttpServer())
        .get(SUMMARY)
        .set('x-test-role', 'CLIENT')
        .expect(200);
      expect(res.body).toEqual({ projectId: PROJECT, status: 'AWAITING_PAYMENT' });
      expect(checkout.getSummary).toHaveBeenCalledWith(
        expect.objectContaining({ sub: 'client-1' }),
        PROJECT,
      );
    });

    it('403 for a doer', async () => {
      await request(app.getHttpServer()).get(SUMMARY).set('x-test-role', 'DOER').expect(403);
      expect(checkout.getSummary).not.toHaveBeenCalled();
    });

    it('400 for a project id that is not a UUID', async () => {
      await request(app.getHttpServer())
        .get('/api/v1/projects/not-a-uuid/payment-summary')
        .set('x-test-role', 'CLIENT')
        .expect(400);
    });
  });

  describe('POST payment-intent', () => {
    it('passes user, project, body, key and ip to the service and answers 200', async () => {
      checkout.createPaymentIntent.mockResolvedValue({ razorpayOrderId: 'order_X' });
      const res = await post({ applyCredits: true, businessGstin: '29AAGCB7383J1Z4' }).expect(200);
      expect(res.body).toEqual({ razorpayOrderId: 'order_X' });
      expect(checkout.createPaymentIntent).toHaveBeenCalledWith(
        expect.objectContaining({ sub: 'client-1', role: 'CLIENT' }),
        PROJECT,
        { applyCredits: true, businessGstin: '29AAGCB7383J1Z4' },
        KEY,
        expect.anything(),
      );
    });

    it('400 when the Idempotency-Key header is missing', async () => {
      const res = await post({ applyCredits: true }, null).expect(400);
      expect(res.body.message).toMatch(/Idempotency-Key/);
      expect(checkout.createPaymentIntent).not.toHaveBeenCalled();
    });

    it('400 when the Idempotency-Key is not a UUID v4', async () => {
      await post({ applyCredits: true }, 'not-a-key').expect(400);
      expect(checkout.createPaymentIntent).not.toHaveBeenCalled();
    });

    it.each([
      ['applyCredits missing', {}],
      ['applyCredits as the string "true"', { applyCredits: 'true' }],
      ['applyCredits as the string "false"', { applyCredits: 'false' }],
      ['applyCredits as a number', { applyCredits: 1 }],
      ['an amount sent by the client', { applyCredits: true, amountMinor: 1 }],
      ['a GSTIN that is far too long', { applyCredits: true, businessGstin: 'X'.repeat(50) }],
    ])('400 for %s', async (_label, body) => {
      await post(body).expect(400);
      expect(checkout.createPaymentIntent).not.toHaveBeenCalled();
    });

    it.each(['DOER', 'SUPERVISOR', 'SUPPORT'])('403 for role %s', async (role) => {
      await post({ applyCredits: true }, KEY, role).expect(403);
      expect(checkout.createPaymentIntent).not.toHaveBeenCalled();
    });

    it('429 after 10 requests in a minute, and the service is not called for the 11th', async () => {
      checkout.createPaymentIntent.mockResolvedValue({ razorpayOrderId: 'order_X' });
      const statuses: number[] = [];
      for (let i = 0; i < 11; i++) statuses.push((await post()).status);
      expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
      expect(statuses[10]).toBe(429);
      expect(checkout.createPaymentIntent).toHaveBeenCalledTimes(10);
    });
  });
});
