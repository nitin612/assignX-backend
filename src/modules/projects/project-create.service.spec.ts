import { BadRequestException, HttpException, Logger } from '@nestjs/common';
import { Role } from '@prisma/client';
import { NOT_AGREED, ProjectCreateService } from './project-create.service';

const ID = '3f0c1d2e-4b5a-4c6d-8e7f-9a0b1c2d3e4f';
const FILE_ID = '0b9ad1f0-93c5-4a55-8a4e-1f2e3d4c5b6a';
const USER = { sub: 'client-1', role: Role.CLIENT, email: 'x@test.dev', fullName: 'X' };
const NOW = new Date('2026-12-25T10:00:00.000Z');
const HOUR = 60 * 60_000;
const FORM = {
  category: 'writing',
  description: 'Write a secret blog about solar panels for homes.',
  answers: { writingKind: 'Script', audience: ' Owners ', tone: 'Formal', keywords: '' },
  fileIds: [FILE_ID],
  agreement: { accepted: true, termsVersion: 't1', refundPolicyVersion: 'r1' },
};

describe('ProjectCreateService', () => {
  let calls: string[];
  let lines: string[];
  let keyRow: { projectId: string; createdAt: Date } | null;
  let twentieth: { createdAt: Date } | null;
  let tx: {
    $queryRaw: jest.Mock;
    taskRequestKey: { findUnique: jest.Mock; upsert: jest.Mock };
    project: { findFirst: jest.Mock; findUnique: jest.Mock; create: jest.Mock };
  };
  let prisma: {
    $transaction: jest.Mock;
    taskRequestKey: { findUnique: jest.Mock };
    taskUpload: { findMany: jest.Mock };
    project: { findUniqueOrThrow: jest.Mock };
    notification: { create: jest.Mock };
  };
  let files: { attachUploads: jest.Mock; checkTaskLimits: jest.Mock };
  let chat: jest.Mock;
  let getDetails: jest.Mock;
  let service: ProjectCreateService;
  const step = <T>(name: string, value: () => T) =>
    jest.fn((..._args: unknown[]) => {
      calls.push(name);
      return Promise.resolve(value());
    });
  const refusal = async (work: Promise<unknown>): Promise<HttpException> =>
    work.then(
      () => {
        throw new Error('was not refused');
      },
      (e) => e,
    );

  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
    calls = [];
    lines = [];
    keyRow = null;
    twentieth = null;
    for (const level of ['log', 'warn', 'error'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((...parts: unknown[]) => void lines.push(JSON.stringify(parts)));
    }
    tx = {
      $queryRaw: step('lock', () => []),
      taskRequestKey: {
        findUnique: step('key', () => keyRow),
        upsert: step('save key', () => ({})),
      },
      project: {
        findFirst: step('limit', () => twentieth),
        findUnique: jest.fn().mockResolvedValue(null),
        create: step('task', () => ({ id: ID })),
      },
    };
    prisma = {
      $transaction: jest.fn(async (work: (db: typeof tx) => Promise<unknown>) => {
        const result = await work(tx);
        calls.push('commit');
        return result;
      }),
      taskRequestKey: { findUnique: jest.fn().mockResolvedValue(null) },
      taskUpload: { findMany: jest.fn().mockResolvedValue([{ sizeBytes: 1 }]) },
      project: {
        findUniqueOrThrow: jest.fn().mockResolvedValue({ title: 'T', projectCode: 'AX-1' }),
      },
      notification: { create: step('notification', () => ({})) },
    };
    files = {
      attachUploads: step('files', () => undefined),
      checkTaskLimits: step('file limits', () => undefined),
    };
    chat = step('chat', () => undefined);
    getDetails = jest.fn().mockResolvedValue({ id: ID });
    service = new ProjectCreateService(
      prisma as never,
      files as never,
      { getDetails } as never,
      { onProjectEvent: chat } as never,
    );
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('locks first, saves everything in one transaction, then tells the client', async () => {
    const result = await service.create(USER, FORM, 'k');
    expect(result).toEqual({ created: true, task: { id: ID } });
    expect(calls).toEqual([
      'lock',
      'key',
      'limit',
      'task',
      'files',
      'file limits',
      'save key',
      'commit',
      'notification',
      'chat',
    ]);
    expect(tx.project.create.mock.calls[0][0].data).toMatchObject({
      clientId: USER.sub,
      title: 'Write a secret blog about solar panels for homes.',
      categoryAnswers: { writingKind: 'Script', audience: 'Owners', tone: 'Formal' },
      termsAcceptedAt: NOW,
      termsVersion: 't1',
      refundPolicyVersion: 'r1',
      progress: 0,
    });
    expect(files.attachUploads).toHaveBeenCalledWith(tx, USER.sub, ID, [FILE_ID]);
    expect(getDetails).toHaveBeenCalledWith(USER, ID);
  });

  it('a key found only after the lock gives the first task and repeats nothing', async () => {
    keyRow = { projectId: 'first', createdAt: new Date(NOW.getTime() - 24 * HOUR + 1) };
    expect((await service.create(USER, FORM, 'k')).created).toBe(false);
    expect(calls).toEqual(['lock', 'key', 'commit']);
    expect(getDetails).toHaveBeenCalledWith(USER, 'first');
  });

  it('a key of exactly 24 hours ago is replaced', async () => {
    keyRow = { projectId: 'first', createdAt: new Date(NOW.getTime() - 24 * HOUR) };
    expect((await service.create(USER, FORM, 'k')).created).toBe(true);
    expect(tx.taskRequestKey.upsert.mock.calls[0][0].update).toEqual({
      projectId: ID,
      createdAt: NOW,
    });
  });

  it('saves no key when none is sent', async () => {
    await service.create(USER, FORM);
    expect(calls).not.toContain('key');
    expect(calls).not.toContain('save key');
  });

  it('answers 429 with the wait when the 20th newest task is under an hour old', async () => {
    twentieth = { createdAt: new Date(NOW.getTime() - HOUR + 90_000) };
    const error = await refusal(service.create(USER, FORM));
    expect(error.getStatus()).toBe(429);
    expect(error.getResponse()).toEqual({ message: 'too many requests', retryAfter: 90 });
    expect(calls).toEqual(['lock', 'limit']);
  });

  it('names every wrong field once, with the files, before any transaction', async () => {
    prisma.taskUpload.findMany.mockResolvedValue([]);
    const body = { ...FORM, step: 2, timing: 'soon', title: 'x', description: 5 };
    const error = await refusal(service.create(USER, body, ''));
    expect(error).toBeInstanceOf(BadRequestException);
    const { message, errors } = error.getResponse() as {
      message: string;
      errors: { field: string }[];
    };
    expect(message).toBe('Some fields are not valid');
    expect(errors.map((e) => e.field).sort()).toEqual([
      'Idempotency-Key',
      'description',
      'fileIds',
      'step',
      'timing',
      'title',
    ]);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('asks for the agreement in the words of the spec, also next to other problems', async () => {
    const alone = await refusal(service.create(USER, { ...FORM, agreement: undefined }));
    expect(alone.message).toBe(NOT_AGREED);
    const more = await refusal(service.create(USER, { ...FORM, agreement: null, title: 'x' }));
    expect(more.getResponse()).toEqual({
      message: 'Some fields are not valid',
      errors: [
        { field: 'agreement', reason: NOT_AGREED },
        { field: 'title', reason: 'must be 4 to 80 characters' },
      ],
    });
  });

  it('passes on neither a database error nor the form text', async () => {
    tx.taskRequestKey.upsert.mockRejectedValue(new Error(`row (${FORM.description})`));
    const error = await refusal(service.create(USER, FORM, 'k'));
    expect(error.getStatus()).toBe(500);
    expect(error.message).toBe('could not create the task, please try again');
    expect(error.cause).toBeUndefined();
    expect(calls).not.toContain('notification');
    expect(calls).not.toContain('chat');
    expect(lines.join()).toContain('create');
    expect(lines.join()).not.toMatch(/secret|solar/);
  });

  it('still answers with the task when the notification and the chat fail', async () => {
    prisma.notification.create.mockRejectedValue(new Error(FORM.description));
    chat.mockRejectedValue(new Error(FORM.description));
    expect((await service.create(USER, FORM)).created).toBe(true);
    expect(lines.join()).toContain('create.notification');
    expect(lines.join()).toContain('create.chat');
    expect(lines.join()).not.toContain('solar');
  });
});
