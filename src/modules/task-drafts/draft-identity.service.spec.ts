import { ConfigService } from '@nestjs/config';
import { createHash } from 'crypto';
import type { Response } from 'express';
import { PrismaService } from '../../database/prisma/prisma.service';
import {
  DRAFT_COOKIE_MAX_AGE_MS,
  DRAFT_COOKIE_NAME,
  DraftIdentityService,
  hashDraftKey,
  readDraftKey,
} from './draft-identity.service';
import { DraftStorageService } from './draft-storage.service';

function service(nodeEnv = 'development', prefix = 'api/v1') {
  const config = {
    get: (k: string, d?: unknown) => ({ nodeEnv, 'api.prefix': prefix })[k] ?? d,
  } as ConfigService;
  return new DraftIdentityService({} as PrismaService, {} as DraftStorageService, config);
}

function fakeResponse() {
  const res = { cookie: jest.fn(), clearCookie: jest.fn() };
  return res as unknown as Response & { cookie: jest.Mock; clearCookie: jest.Mock };
}

describe('DraftIdentityService: draft key cookie', () => {
  it('AC3 (2.1): issues an HttpOnly cookie holding 32 random bytes', () => {
    const res = fakeResponse();
    const { key } = service().issueKey(res);
    expect(Buffer.from(key, 'base64url')).toHaveLength(32);
    const [name, value, options] = res.cookie.mock.calls[0];
    expect(name).toBe(DRAFT_COOKIE_NAME);
    expect(value).toBe(key);
    expect(options).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/api/v1' });
  });

  it('AC3 (2.1): every key is different', () => {
    const s = service();
    const keys = new Set(Array.from({ length: 50 }, () => s.issueKey(fakeResponse()).key));
    expect(keys.size).toBe(50);
  });

  it('AC5 (2.3): the cookie lasts 7 days and is set again on every change', () => {
    const res = fakeResponse();
    const s = service();
    const { key } = s.issueKey(res);
    s.refreshKey(res, key);
    expect(DRAFT_COOKIE_MAX_AGE_MS).toBe(604_800_000);
    expect(res.cookie).toHaveBeenCalledTimes(2);
    for (const call of res.cookie.mock.calls) {
      expect(call[2].maxAge).toBe(DRAFT_COOKIE_MAX_AGE_MS);
    }
  });

  it('marks the cookie Secure outside local and test, and follows the API prefix', () => {
    const res = fakeResponse();
    service('production', '/api/v2/').issueKey(res);
    expect(res.cookie.mock.calls[0][2]).toMatchObject({ secure: true, path: '/api/v2' });
    const local = fakeResponse();
    service('development').issueKey(local);
    expect(local.cookie.mock.calls[0][2].secure).toBe(false);
  });

  it('clears the cookie with the same path', () => {
    const res = fakeResponse();
    service().clearKey(res);
    expect(res.clearCookie).toHaveBeenCalledWith(
      DRAFT_COOKIE_NAME,
      expect.objectContaining({ path: '/api/v1' }),
    );
  });

  it('AC6 (2.4): returns and stores only the SHA-256 of the key', () => {
    const { key, keyHash } = service().issueKey(fakeResponse());
    expect(keyHash).toBe(createHash('sha256').update(key).digest('hex'));
    expect(keyHash).toMatch(/^[0-9a-f]{64}$/);
    expect(keyHash).not.toContain(key);
    expect(hashDraftKey(key)).toBe(keyHash);
  });

  it('AC12 (2.10): ignores a cookie that is not a valid key', () => {
    const { key } = service().issueKey(fakeResponse());
    expect(readDraftKey(key)).toBe(key);
    for (const bad of [
      undefined,
      '',
      'abc',
      `${key}x`,
      key.slice(1),
      `${key.slice(0, 42)}=`,
      42,
      ['x'],
    ]) {
      expect(readDraftKey(bad)).toBeUndefined();
    }
  });
});
