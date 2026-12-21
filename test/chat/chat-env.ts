import * as fs from 'fs';
import * as path from 'path';

/**
 * Chat e2e tests run against a real PostgreSQL database, never the dev one.
 * Import this file first in a chat spec so the URL is set before AppModule loads.
 *
 * Order: CHAT_E2E_DATABASE_URL, else the DATABASE_URL from .env with the database
 * renamed to `assignx_chat_test`. The harness applies migrations to it on start.
 */
function devDatabaseUrl(): string | undefined {
  try {
    const env = fs.readFileSync(path.resolve(__dirname, '../../.env'), 'utf8');
    const line = env.split(/\r?\n/).find((l) => l.startsWith('DATABASE_URL='));
    return line?.slice('DATABASE_URL='.length).trim().replace(/^"|"$/g, '');
  } catch {
    return undefined;
  }
}

function testDatabaseUrl(): string {
  if (process.env.CHAT_E2E_DATABASE_URL) return process.env.CHAT_E2E_DATABASE_URL;
  const dev = devDatabaseUrl();
  if (!dev) {
    throw new Error('Set CHAT_E2E_DATABASE_URL or DATABASE_URL in .env for chat e2e tests');
  }
  const url = new URL(dev);
  url.pathname = '/assignx_chat_test';
  return url.toString();
}

process.env.DATABASE_URL = testDatabaseUrl();
// Migrations plus app boot can exceed Jest's 5 s default on a cold start.
jest.setTimeout(60_000);
process.env.CHAT_SCREENING_ENABLED = 'true';
process.env.CHAT_STORAGE_DIR = path.resolve(__dirname, '../../.tmp/chat-e2e-storage');
// High enough that suites sharing one IP are never throttled.
process.env.THROTTLE_LIMIT = '10000';
