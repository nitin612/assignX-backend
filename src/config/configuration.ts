const optional = (value: string | undefined): string | undefined => {
  const t = value?.trim();
  return t ? t : undefined;
};

export default () => ({
  nodeEnv: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT || '3000', 10),
  /** Number of reverse-proxy hops to trust for client IP (0 = none). Needed for correct rate limiting. */
  trustProxy: parseInt(process.env.TRUST_PROXY || '0', 10),
  database: {
    url: process.env.DATABASE_URL,
  },
  logging: {
    level: process.env.LOG_LEVEL || 'info',
  },
  cors: {
    origins: process.env.CORS_ORIGINS
      ? process.env.CORS_ORIGINS.split(',').map((origin) => origin.trim())
      : ['http://localhost:3000'],
  },
  api: {
    prefix: process.env.API_PREFIX || 'api/v1',
  },
  swagger: {
    enabled: process.env.SWAGGER_ENABLED === 'true',
  },
  throttle: {
    /** Global per-IP ceiling: requests per window. */
    limit: parseInt(process.env.THROTTLE_LIMIT || '100', 10),
    ttlMs: parseInt(process.env.THROTTLE_TTL_MS || '60000', 10),
  },
  // Secrets below have no defaults; validateEnv() rejects the boot if they are missing/invalid.
  razorpay: {
    keyId: process.env.RAZORPAY_KEY_ID,
    keySecret: process.env.RAZORPAY_KEY_SECRET,
    /** Current first, previous second (accepted during secret rotation only). */
    webhookSecrets: [
      optional(process.env.RAZORPAY_WEBHOOK_SECRET),
      optional(process.env.RAZORPAY_WEBHOOK_SECRET_PREVIOUS),
    ].filter((s): s is string => !!s),
    accountId: process.env.RAZORPAY_ACCOUNT_ID,
    mode: process.env.RAZORPAY_KEY_ID?.startsWith('rzp_live_') ? 'live' : 'test',
  },
  razorpayx: {
    keyId: optional(process.env.RAZORPAYX_KEY_ID),
    keySecret: optional(process.env.RAZORPAYX_KEY_SECRET),
    accountNumber: optional(process.env.RAZORPAYX_ACCOUNT_NUMBER),
    webhookSecret: optional(process.env.RAZORPAYX_WEBHOOK_SECRET),
  },
  payments: {
    /** Base64, 32 bytes. AES-256-GCM key for payout details (PAY-02 / PAY-17). */
    encryptionKey: process.env.PAYMENTS_ENCRYPTION_KEY,
    encryptionKeyId: process.env.PAYMENTS_ENCRYPTION_KEY_ID,
    /** Base64 pepper for HMAC hashing of bank identifiers (blacklist matching). */
    hmacPepper: process.env.PAYMENTS_HMAC_PEPPER,
  },
  company: {
    legalName: optional(process.env.COMPANY_LEGAL_NAME),
    gstin: optional(process.env.COMPANY_GSTIN),
    stateCode: optional(process.env.COMPANY_STATE_CODE),
    address: optional(process.env.COMPANY_ADDRESS),
    lutNumber: optional(process.env.COMPANY_LUT_NUMBER),
    sacCode: optional(process.env.INVOICE_SAC_CODE),
  },
});
