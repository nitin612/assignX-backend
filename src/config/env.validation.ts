/**
 * Fail-fast environment validation (PAY-01).
 *
 * - Secrets have NO defaults; a missing or weak secret stops the app from booting.
 * - Error messages name the variable and the rule, and never include the offending value.
 * - Settings owned by later payment tasks (RazorpayX, company/invoice details) are optional
 *   for now but format-checked when present. They become required in PAY-17 / PAY-12 / PAY-13.
 */

export type RawEnv = Record<string, unknown>;

const NODE_ENVS = ['development', 'test', 'staging', 'production'] as const;

/** Values that must never be used as a real secret (old hardcoded default, template placeholders). */
const KNOWN_WEAK_SECRETS = new Set([
  'super-secret-assignx-jwt-key-2026',
  'changeme',
  'change-me',
  'secret',
  'password',
]);

const RZP_KEY_ID = /^rzp_(test|live)_[A-Za-z0-9]+$/;
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

function str(env: RawEnv, key: string): string | undefined {
  const v = env[key];
  if (v === undefined || v === null) return undefined;
  const t = String(v).trim();
  return t === '' ? undefined : t;
}

function base64Bytes(value: string): number | null {
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(value)) return null;
  return Buffer.from(value, 'base64').length;
}

export function validateEnv(env: RawEnv): RawEnv {
  const errors: string[] = [];
  const need = (key: string): string | undefined => {
    const v = str(env, key);
    if (v === undefined) errors.push(`${key} is required`);
    return v;
  };

  // --- Application ---
  const nodeEnv = str(env, 'NODE_ENV') ?? 'development';
  if (!(NODE_ENVS as readonly string[]).includes(nodeEnv)) {
    errors.push(`NODE_ENV must be one of: ${NODE_ENVS.join(', ')}`);
  }

  const port = str(env, 'PORT');
  if (port !== undefined && !(/^\d+$/.test(port) && +port >= 1 && +port <= 65535)) {
    errors.push('PORT must be an integer between 1 and 65535');
  }

  const trustProxy = str(env, 'TRUST_PROXY');
  if (trustProxy !== undefined && !/^\d+$/.test(trustProxy)) {
    errors.push('TRUST_PROXY must be a non-negative integer (number of proxy hops)');
  }

  // --- Database ---
  const dbUrl = need('DATABASE_URL');
  if (dbUrl !== undefined && !/^postgres(ql)?:\/\//.test(dbUrl)) {
    errors.push('DATABASE_URL must be a postgresql:// connection string');
  }

  // --- Auth ---
  const jwt = need('JWT_SECRET');
  if (jwt !== undefined) {
    if (jwt.length < 32) errors.push('JWT_SECRET must be at least 32 characters');
    if (KNOWN_WEAK_SECRETS.has(jwt.toLowerCase()))
      errors.push('JWT_SECRET must not be a known placeholder');
  }

  // --- Razorpay (collection) ---
  const keyId = need('RAZORPAY_KEY_ID');
  let keyMode: 'test' | 'live' | undefined;
  if (keyId !== undefined) {
    const m = RZP_KEY_ID.exec(keyId);
    if (!m) errors.push('RAZORPAY_KEY_ID must look like rzp_test_xxx or rzp_live_xxx');
    else keyMode = m[1] as 'test' | 'live';
  }
  need('RAZORPAY_KEY_SECRET');
  checkSecret(env, 'RAZORPAY_WEBHOOK_SECRET', errors, true);
  checkSecret(env, 'RAZORPAY_WEBHOOK_SECRET_PREVIOUS', errors, false);
  const accountId = need('RAZORPAY_ACCOUNT_ID');
  if (accountId !== undefined && !/^acc_[A-Za-z0-9]+$/.test(accountId)) {
    errors.push('RAZORPAY_ACCOUNT_ID must look like acc_xxx');
  }

  // --- RazorpayX (payouts; required from PAY-17 / PAY-21) ---
  const xKeyId = str(env, 'RAZORPAYX_KEY_ID');
  if (xKeyId !== undefined) {
    const m = RZP_KEY_ID.exec(xKeyId);
    if (!m) errors.push('RAZORPAYX_KEY_ID must look like rzp_test_xxx or rzp_live_xxx');
    else if (keyMode && m[1] !== keyMode) {
      errors.push(
        'RAZORPAYX_KEY_ID and RAZORPAY_KEY_ID must both be test keys or both be live keys',
      );
    }
  }
  const xAccount = str(env, 'RAZORPAYX_ACCOUNT_NUMBER');
  if (xAccount !== undefined && !/^\d{6,20}$/.test(xAccount)) {
    errors.push('RAZORPAYX_ACCOUNT_NUMBER must be 6-20 digits');
  }
  checkSecret(env, 'RAZORPAYX_WEBHOOK_SECRET', errors, false);

  // --- Live / test key guard (E26) ---
  if (keyMode === 'live' && nodeEnv !== 'production') {
    errors.push('Live Razorpay keys (rzp_live_) are only allowed when NODE_ENV=production');
  }
  if (keyMode === 'test' && nodeEnv === 'production') {
    errors.push('Test Razorpay keys (rzp_test_) are not allowed when NODE_ENV=production');
  }

  // --- Field encryption / hashing keys ---
  const encKey = need('PAYMENTS_ENCRYPTION_KEY');
  if (encKey !== undefined && base64Bytes(encKey) !== 32) {
    errors.push('PAYMENTS_ENCRYPTION_KEY must be base64 and decode to exactly 32 bytes');
  }
  const encKeyId = need('PAYMENTS_ENCRYPTION_KEY_ID');
  if (encKeyId !== undefined && !/^[A-Za-z0-9_-]{1,32}$/.test(encKeyId)) {
    errors.push('PAYMENTS_ENCRYPTION_KEY_ID must be 1-32 characters of A-Z a-z 0-9 _ -');
  }
  const pepper = need('PAYMENTS_HMAC_PEPPER');
  if (pepper !== undefined && (base64Bytes(pepper) ?? 0) < 32) {
    errors.push('PAYMENTS_HMAC_PEPPER must be base64 and decode to at least 32 bytes');
  }

  // --- Company / invoice details (required from PAY-12) ---
  const gstin = str(env, 'COMPANY_GSTIN');
  if (gstin !== undefined && !GSTIN.test(gstin)) errors.push('COMPANY_GSTIN is not a valid GSTIN');
  const state = str(env, 'COMPANY_STATE_CODE');
  if (state !== undefined && !/^\d{2}$/.test(state)) {
    errors.push('COMPANY_STATE_CODE must be a 2-digit GST state code');
  }

  // --- Chat screening (CH-001, PRD §13.4) ---
  // A fixed sign-in code lets anyone into any account, so it is for local testing only.
  const staticOtp = str(env, 'AUTH_DEV_STATIC_OTP');
  if (staticOtp !== undefined) {
    if (nodeEnv === 'production') {
      errors.push('AUTH_DEV_STATIC_OTP must not be set when NODE_ENV=production');
    } else if (!/^\d{6}$/.test(staticOtp)) {
      errors.push('AUTH_DEV_STATIC_OTP must be exactly 6 digits');
    }
  }

  // Unscreened chat would let contact details and expert identities through, so production
  // never runs without it. Other environments may switch it off for local work.
  if (nodeEnv === 'production') {
    const enabled = str(env, 'CHAT_SCREENING_ENABLED') === 'true';
    if (!enabled || str(env, 'ANTHROPIC_API_KEY') === undefined) {
      errors.push(
        'Chat screening must be enabled in production (CHAT_SCREENING_ENABLED=true and ANTHROPIC_API_KEY set)',
      );
    }
  }
  const screeningTimeout = str(env, 'CHAT_SCREENING_TIMEOUT_MS');
  if (
    screeningTimeout !== undefined &&
    !(/^\d+$/.test(screeningTimeout) && +screeningTimeout >= 1 && +screeningTimeout <= 60_000)
  ) {
    errors.push('CHAT_SCREENING_TIMEOUT_MS must be an integer between 1 and 60000');
  }

  if (errors.length > 0) {
    throw new Error(
      `Environment validation failed:\n${errors.map((e) => `  - ${e}`).join('\n')}\n` +
        'Compare your .env with .env.example. Values are intentionally not shown.',
    );
  }

  return env;
}

function checkSecret(env: RawEnv, key: string, errors: string[], required: boolean): void {
  const v = str(env, key);
  if (v === undefined) {
    if (required) errors.push(`${key} is required`);
    return;
  }
  if (v.length < 32) errors.push(`${key} must be at least 32 characters`);
}
