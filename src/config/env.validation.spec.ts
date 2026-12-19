import { validateEnv } from './env.validation';

const b64 = (bytes: number) => Buffer.alloc(bytes, 7).toString('base64');

const validEnv = (): Record<string, string> => ({
  NODE_ENV: 'development',
  DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/assignx_dev?schema=public',
  JWT_SECRET: 'j'.repeat(48),
  RAZORPAY_KEY_ID: 'rzp_test_AbC123xyz',
  RAZORPAY_KEY_SECRET: 'rzp-key-secret-value',
  RAZORPAY_WEBHOOK_SECRET: 'w'.repeat(40),
  RAZORPAY_ACCOUNT_ID: 'acc_AbC123xyz',
  PAYMENTS_ENCRYPTION_KEY: b64(32),
  PAYMENTS_ENCRYPTION_KEY_ID: 'k1',
  PAYMENTS_HMAC_PEPPER: b64(32),
});

/** What production needs on top of the base environment (live keys). */
const productionEnv = (): Record<string, string> => ({
  ...validEnv(),
  NODE_ENV: 'production',
  RAZORPAY_KEY_ID: 'rzp_live_AbC123xyz',
});

const messageFor = (env: Record<string, unknown>): string => {
  try {
    validateEnv(env);
  } catch (e) {
    return (e as Error).message;
  }
  return '';
};

describe('validateEnv', () => {
  it('accepts a complete, valid development environment', () => {
    expect(() => validateEnv(validEnv())).not.toThrow();
  });

  it.each([
    'DATABASE_URL',
    'JWT_SECRET',
    'RAZORPAY_KEY_ID',
    'RAZORPAY_KEY_SECRET',
    'RAZORPAY_WEBHOOK_SECRET',
    'RAZORPAY_ACCOUNT_ID',
    'PAYMENTS_ENCRYPTION_KEY',
    'PAYMENTS_ENCRYPTION_KEY_ID',
    'PAYMENTS_HMAC_PEPPER',
  ])('refuses to boot when %s is missing', (key) => {
    const env: Record<string, unknown> = validEnv();
    delete env[key];
    expect(messageFor(env)).toContain(`${key} is required`);
  });

  it('treats blank values as missing', () => {
    expect(messageFor({ ...validEnv(), JWT_SECRET: '   ' })).toContain('JWT_SECRET is required');
  });

  describe('JWT_SECRET', () => {
    it('rejects short secrets', () => {
      expect(messageFor({ ...validEnv(), JWT_SECRET: 'short' })).toContain('at least 32');
    });

    it('rejects the previously hardcoded default', () => {
      expect(
        messageFor({ ...validEnv(), JWT_SECRET: 'super-secret-assignx-jwt-key-2026' }),
      ).toContain('known placeholder');
    });
  });

  describe('live/test key guard (E26)', () => {
    it('refuses AUTH_DEV_STATIC_OTP in production', () => {
      const env = { ...productionEnv(), AUTH_DEV_STATIC_OTP: '123123' };
      expect(messageFor(env)).toContain(
        'AUTH_DEV_STATIC_OTP must not be set when NODE_ENV=production',
      );
    });

    it('accepts a 6-digit AUTH_DEV_STATIC_OTP outside production and rejects other shapes', () => {
      expect(() => validateEnv({ ...validEnv(), AUTH_DEV_STATIC_OTP: '123123' })).not.toThrow();
      expect(messageFor({ ...validEnv(), AUTH_DEV_STATIC_OTP: 'abc' })).toContain(
        'must be exactly 6 digits',
      );
    });

    it('rejects live keys outside production', () => {
      const env = { ...validEnv(), RAZORPAY_KEY_ID: 'rzp_live_AbC123xyz', NODE_ENV: 'staging' };
      expect(messageFor(env)).toContain('only allowed when NODE_ENV=production');
    });

    it('rejects test keys in production', () => {
      const env = { ...validEnv(), NODE_ENV: 'production' };
      expect(messageFor(env)).toContain('not allowed when NODE_ENV=production');
    });

    it('accepts live keys in production', () => {
      expect(() => validateEnv(productionEnv())).not.toThrow();
    });

    it('rejects mixing test collection keys with live payout keys', () => {
      const env = { ...validEnv(), RAZORPAYX_KEY_ID: 'rzp_live_AbC123xyz' };
      expect(messageFor(env)).toContain('both be test keys or both be live keys');
    });
  });

  describe('chat screening (optional until the content moderation service)', () => {
    it.each(['production', 'staging', 'development'])(
      'allows screening to be off in %s',
      (nodeEnv) => {
        const env: Record<string, string> = {
          ...productionEnv(),
          NODE_ENV: nodeEnv,
          CHAT_SCREENING_ENABLED: 'false',
        };
        if (nodeEnv !== 'production') env.RAZORPAY_KEY_ID = 'rzp_test_AbC123xyz';
        expect(() => validateEnv(env)).not.toThrow();
      },
    );

    it('allows screening to be on with a key in production', () => {
      const env = {
        ...productionEnv(),
        CHAT_SCREENING_ENABLED: 'true',
        ANTHROPIC_API_KEY: 'sk-ant-test-key',
      };
      expect(() => validateEnv(env)).not.toThrow();
    });

    it.each(['0', '-5', 'fast', '60001'])('rejects CHAT_SCREENING_TIMEOUT_MS=%s', (value) => {
      expect(messageFor({ ...validEnv(), CHAT_SCREENING_TIMEOUT_MS: value })).toContain(
        'CHAT_SCREENING_TIMEOUT_MS',
      );
    });

    it('never echoes the API key', () => {
      const msg = messageFor({
        ...productionEnv(),
        ANTHROPIC_API_KEY: 'sk-ant-test-key',
        CHAT_SCREENING_TIMEOUT_MS: 'fast',
      });
      expect(msg).not.toContain('sk-ant-test-key');
    });
  });

  describe('format checks', () => {
    it.each([
      ['RAZORPAY_KEY_ID', 'not-a-key'],
      ['RAZORPAY_ACCOUNT_ID', 'xyz_123'],
      ['RAZORPAY_WEBHOOK_SECRET', 'too-short'],
      ['RAZORPAY_WEBHOOK_SECRET_PREVIOUS', 'too-short'],
      ['RAZORPAYX_WEBHOOK_SECRET', 'too-short'],
      ['RAZORPAYX_ACCOUNT_NUMBER', 'abc'],
      ['PAYMENTS_ENCRYPTION_KEY', b64(16)],
      ['PAYMENTS_ENCRYPTION_KEY', '***not-base64***'],
      ['PAYMENTS_ENCRYPTION_KEY_ID', 'bad id!'],
      ['PAYMENTS_HMAC_PEPPER', b64(8)],
      ['COMPANY_GSTIN', '12345'],
      ['COMPANY_STATE_CODE', 'PB'],
      ['DATABASE_URL', 'mysql://localhost/db'],
      ['PORT', '99999'],
      ['TRUST_PROXY', 'yes'],
      ['NODE_ENV', 'qa'],
    ])('rejects invalid %s', (key, value) => {
      expect(messageFor({ ...validEnv(), [key]: value })).toContain(key);
    });

    it('accepts a valid GSTIN and state code', () => {
      const env = { ...validEnv(), COMPANY_GSTIN: '03AABCA1234F1Z5', COMPANY_STATE_CODE: '03' };
      expect(() => validateEnv(env)).not.toThrow();
    });
  });

  it('never echoes secret values in the error message', () => {
    const msg = messageFor({
      ...validEnv(),
      JWT_SECRET: 'tiny-secret-value',
      RAZORPAY_KEY_SECRET: undefined,
      RAZORPAY_WEBHOOK_SECRET: 'leaky-webhook',
    });
    expect(msg).not.toContain('tiny-secret-value');
    expect(msg).not.toContain('leaky-webhook');
  });

  it('reports every problem at once', () => {
    const msg = messageFor({});
    expect(msg).toContain('DATABASE_URL');
    expect(msg).toContain('JWT_SECRET');
    expect(msg).toContain('PAYMENTS_HMAC_PEPPER');
  });
});
