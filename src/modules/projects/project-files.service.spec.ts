import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHmac, randomUUID } from 'crypto';
import { PrismaService } from '../../database/prisma/prisma.service';
import { ProjectAccessService } from './project-access.service';
import { ProjectFilesService } from './project-files.service';
import { ProjectStorageService } from './project-storage.service';

const JWT_SECRET = 'x'.repeat(40);
const KEY = 'task-files/c/new.pdf';

function setup() {
  const db = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    taskUpload: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn() },
    projectAttachment: { findFirst: jest.fn().mockResolvedValue(null) },
  };
  const prisma = { ...db, $transaction: (run: (tx: typeof db) => unknown) => run(db) };
  const storage = {
    save: jest.fn().mockResolvedValue(KEY),
    deleteMany: jest.fn().mockResolvedValue([]),
    open: jest.fn(),
  };
  const service = new ProjectFilesService(
    prisma as unknown as PrismaService,
    {} as ProjectAccessService,
    storage as unknown as ProjectStorageService,
    new JwtService({}),
    new ConfigService({ JWT_SECRET, api: { prefix: 'api/v1' } }),
  );
  return { service, db, storage };
}

const file = (name = 'secret-name.pdf', content = '%PDF') => ({
  originalname: name,
  buffer: Buffer.from(content),
  size: content.length,
});
const SAVE_FAILED = { status: 503, message: 'could not save the file, please try again' };

describe('ProjectFilesService upload failures (AD-13)', () => {
  let logged: unknown[];
  beforeEach(() => {
    logged = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...args) => void logged.push(args));
    }
  });
  afterEach(() => jest.restoreAllMocks());

  it('AC10: storage fails: 503 and no row', async () => {
    const { service, db, storage } = setup();
    storage.save.mockRejectedValue(new Error('ENOSPC secret-name.pdf'));
    await expect(service.upload(randomUUID(), file())).rejects.toMatchObject(SAVE_FAILED);
    expect(db.taskUpload.create).not.toHaveBeenCalled();
    expect(storage.deleteMany).not.toHaveBeenCalled();
    expect(JSON.stringify(logged)).not.toContain('secret-name');
  });

  it('AC10: the database fails after the bytes were stored: 503 and the bytes are removed', async () => {
    const { service, db, storage } = setup();
    db.taskUpload.create.mockRejectedValue(new Error('lost while saving secret-name.pdf'));
    storage.deleteMany.mockResolvedValue([KEY]);
    await expect(service.upload(randomUUID(), file())).rejects.toMatchObject(SAVE_FAILED);
    expect(storage.deleteMany).toHaveBeenCalledWith([KEY]);
    const lines = JSON.stringify(logged);
    expect(lines).toContain('file.storage.delete');
    expect(lines).not.toContain('secret-name');
    expect(lines).not.toContain(KEY);
  });

  it('AC12: over the limit: 429 with the wait, before any bytes are stored', async () => {
    const { service, db, storage } = setup();
    db.taskUpload.findFirst.mockResolvedValue({ createdAt: new Date(Date.now() - 59 * 60_000) });
    const error = await service.upload(randomUUID(), file()).catch((e) => e);
    expect(error.getStatus()).toBe(429);
    expect(error.getResponse().message).toBe('too many requests');
    expect(error.getResponse().retryAfter).toBeGreaterThan(55);
    expect(error.getResponse().retryAfter).toBeLessThanOrEqual(60);
    expect(storage.save).not.toHaveBeenCalled();
  });

  it('AC12: another request took the last place under the lock: 429 and the bytes are removed', async () => {
    const { service, db, storage } = setup();
    db.taskUpload.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ createdAt: new Date() });
    await expect(service.upload(randomUUID(), file())).rejects.toMatchObject({ status: 429 });
    expect(storage.deleteMany).toHaveBeenCalledWith([KEY]);
  });

  it('AC8: a file over 25 MB is refused here too, whatever the route lets in', async () => {
    const { service, storage } = setup();
    await expect(
      service.upload(randomUUID(), { ...file(), size: 25 * 1024 * 1024 + 1 }),
    ).rejects.toMatchObject({ status: 400, message: 'a file can be at most 25 MB' });
    expect(storage.save).not.toHaveBeenCalled();
  });
});

describe('ProjectFilesService link tokens (AD-13)', () => {
  const jwt = new JwtService({});
  const keyFor = (name: string) => createHmac('sha256', JWT_SECRET).update(name).digest('base64');
  const own = keyFor('project-file-download');
  const fileId = randomUUID();

  it('AC11: an expired, changed or other token gives 410 and never reaches the database', async () => {
    const { service, db } = setup();
    const good = { purpose: 'project-file', fileId };
    const sign = (payload: object, secret: string, expiresIn = 900) =>
      jwt.sign(payload, { secret, expiresIn });
    const valid = sign(good, own);
    const [header, , signature] = valid.split('.');
    const otherFile = Buffer.from(
      JSON.stringify({ ...jwt.decode<object>(valid), fileId: randomUUID() }),
    ).toString('base64url');
    const none = Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url');
    const tokens: unknown[] = [
      undefined,
      '',
      'abc',
      ['a', 'b'],
      { a: 1 },
      'x'.repeat(5000),
      sign(good, own, -1),
      sign(good, JWT_SECRET), // the sign-in key
      sign(good, keyFor('task-file-download')), // the drafts route's key
      sign({ purpose: 'task-file', fileId }, own),
      sign({ sub: fileId }, own),
      sign({ purpose: 'project-file', fileId: 'x' }, own),
      `${header}.${otherFile}.${signature}`, // a link bent to another file
      `${none}.${valid.split('.')[1]}.`,
    ];
    for (const token of tokens) {
      await expect(service.openByToken(token)).rejects.toMatchObject({
        status: 410,
        message: 'this link has expired',
      });
    }
    expect(db.projectAttachment.findFirst).not.toHaveBeenCalled();
    // The same payload with nothing changed gets past the token check.
    await expect(service.openByToken(valid)).rejects.toMatchObject({ status: 404 });
  });
});
