// Deterministic, non-secret values so AppModule's env validation passes in e2e tests.
// Real secrets are never needed here: Prisma and the payment gateway are mocked.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test?schema=public';
process.env.JWT_SECRET = 'e2e-only-jwt-secret-0123456789-0123456789';
process.env.RAZORPAY_KEY_ID = 'rzp_test_e2eKeyId000';
process.env.RAZORPAY_KEY_SECRET = 'e2e-only-razorpay-key-secret';
process.env.RAZORPAY_WEBHOOK_SECRET = 'e2e-only-webhook-secret-0123456789-0123456789';
process.env.RAZORPAY_ACCOUNT_ID = 'acc_e2eAccount000';
process.env.PAYMENTS_ENCRYPTION_KEY = Buffer.alloc(32, 1).toString('base64');
process.env.PAYMENTS_ENCRYPTION_KEY_ID = 'e2e';
process.env.PAYMENTS_HMAC_PEPPER = Buffer.alloc(32, 2).toString('base64');
