export default () => ({
  nodeEnv: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT || '3000', 10),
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
  chat: {
    // AI screening of client/expert messages (PRD §13.4). Off by default for now; when off,
    // every message is delivered without screening. Set CHAT_SCREENING_ENABLED=true to turn it on.
    screeningEnabled: process.env.CHAT_SCREENING_ENABLED === 'true',
    // Claude Haiku per PRD §13.4. ANTHROPIC_API_KEY is read by the Anthropic SDK directly.
    screeningModel: process.env.CHAT_SCREENING_MODEL || 'claude-haiku-5-5',
    // Upper bound before failing closed (message held). PRD latency target is <800ms p95.
    screeningTimeoutMs: parseInt(process.env.CHAT_SCREENING_TIMEOUT_MS || '4000', 10),
    // Private, non-public storage root for chat attachments
    storageDir: process.env.CHAT_STORAGE_DIR || 'storage',
  },
});
