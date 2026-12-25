import { BadRequestException, Logger } from '@nestjs/common';
import { ProjectStatus, ProjectUrgency, Role, TaskCategory, TaskTiming } from '@prisma/client';
import { HAS_QUOTE, ProjectEditService, TASK_CLOSED, planEdit } from './project-edit.service';

const ID = '3f0c1d2e-4b5a-4c6d-8e7f-9a0b1c2d3e4f';
const FILE_A = 'aaaaaaaa-4b5a-4c6d-8e7f-9a0b1c2d3e4f';
const FILE_B = 'bbbbbbbb-4b5a-4c6d-8e7f-9a0b1c2d3e4f';
const USER = { sub: 'client-1', role: Role.CLIENT, email: 'x@test.dev' };
const NOW = new Date('2026-12-25T10:00:00.000Z');
const DETAILS = { id: ID, title: 'the details' };

const TASK = {
  status: ProjectStatus.AWAITING_QUOTE as ProjectStatus,
  title: 'Blog about solar panels',
  taskCategory: TaskCategory.WRITING_CONTENT as TaskCategory | null,
  outcomeDescription: 'Write a 1,500 word blog about solar panels.',
  categoryAnswers: { writingKind: 'Blog or article', audience: 'Home owners', tone: 'Formal' },
  extraNotes: 'Use simple English.' as string | null,
  timing: TaskTiming.NO_FIXED_DEADLINE as TaskTiming | null,
  customDate: null as Date | null,
  clientTimeZone: 'America/New_York' as string | null,
  urgency: ProjectUrgency.EXPRESS as ProjectUrgency,
  attachments: [{ id: FILE_A }],
};
type Task = typeof TASK;
const plan = (body: Record<string, unknown>, over: Partial<Task> = {}) =>
  planEdit({ ...TASK, ...over }, body, NOW);
const wrongFields = (body: Record<string, unknown>, over: Partial<Task> = {}) =>
  plan(body, over).errors.map((e) => e.field);

describe('planEdit', () => {
  it('changes nothing for an empty edit or values that are already saved', () => {
    const same = {
      title: TASK.title,
      description: `  ${TASK.outcomeDescription} `,
      answers: { tone: 'Formal', keywords: '' },
      extraNotes: TASK.extraNotes,
      timing: 'none',
      customDate: null,
      timeZone: 'Asia/Kolkata',
      urgency: 'express',
    };
    for (const body of [{}, same]) {
      expect(plan(body)).toEqual({ data: {}, fields: [], errors: [] });
    }
  });

  it.each([
    ['Asia/Kolkata', {}],
    ['Asia/Kolkata', { timeZone: 'Asia/Calcutta' }],
    [null, {}],
  ])('does not call the time zone %s changed when the client kept it (7.10)', (saved, sent) => {
    const { data, fields } = plan({ timing: '1_week', ...sent }, { clientTimeZone: saved });
    expect(fields).toEqual(['timing']);
    expect(['Asia/Kolkata', 'Asia/Calcutta']).toContain(data.clientTimeZone);
    // 1 January, 23:59:59 in India
    expect(data.deadlineAt).toEqual(new Date('2027-01-01T18:29:59.000Z'));
  });

  it('refuses a date too far away to save, in any time zone', () => {
    const far = { timing: 'custom', customDate: '9999-12-31', timeZone: 'America/New_York' };
    expect(wrongFields(far)).toEqual(['customDate']);
  });

  it('merges answers question by question', () => {
    const { data, fields, errors } = plan({
      answers: { audience: ' Schools ', wordCount: '1500', keywords: null },
    });
    expect(errors).toEqual([]);
    expect(fields).toEqual(['answers']);
    expect(data).toEqual({
      categoryAnswers: {
        writingKind: 'Blog or article',
        audience: 'Schools',
        tone: 'Formal',
        wordCount: '1500',
      },
    });
  });

  it.each([null, ''])('clears optional fields sent as %j', (empty) => {
    const saved = {
      timing: TaskTiming.CUSTOM_DATE,
      customDate: new Date('2027-01-10T00:00:00Z'),
      categoryAnswers: { ...TASK.categoryAnswers, keywords: 'solar' },
    };
    const { data, fields, errors } = plan(
      {
        extraNotes: empty,
        timing: empty,
        customDate: empty,
        urgency: empty,
        answers: { keywords: empty },
      },
      saved,
    );
    expect(errors).toEqual([]);
    expect(fields).toEqual(['answers', 'extraNotes', 'timing', 'customDate', 'urgency']);
    expect(data).toEqual({
      categoryAnswers: TASK.categoryAnswers,
      extraNotes: null,
      timing: 'NO_FIXED_DEADLINE',
      customDate: null,
      urgency: 'STANDARD',
      deadlineAt: null,
      deadlineDate: null,
      timelineType: 'FLEXIBLE',
      clientTimeZone: 'America/New_York',
    });
  });

  it('a title: sent, cleared and wrong', () => {
    expect(plan({ title: '  New title ' }).data).toEqual({ title: 'New title' });
    expect(plan({ title: '\u{1F600}'.repeat(80) }).errors).toEqual([]);
    // Cleared: made from the description, also one sent in the same edit.
    expect(plan({ title: '' }).data).toEqual({ title: TASK.outcomeDescription });
    expect(
      plan({ title: null, description: 'A blog on wind power. Long and simple.' }).data,
    ).toEqual({
      title: 'A blog on wind power.',
      outcomeDescription: 'A blog on wind power. Long and simple.',
    });
    for (const title of ['abc', 'x'.repeat(81), 5, ['Some title'], {}]) {
      expect(wrongFields({ title })).toEqual(['title']);
    }
    expect(plan({ description: 'A blog on wind power. Long and simple.' }).fields).toEqual([
      'description',
    ]);
  });

  it('names every wrong field once, and the fields that cannot be changed', () => {
    expect(
      wrongFields({
        category: 'design',
        code: 'AX-1',
        status: 'completed',
        agreement: { accepted: true },
        step: 2,
        budget: 5,
        description: ' ',
        extraNotes: 7,
        timing: 'someday',
        customDate: '2027-02-30',
        urgency: 'now',
        title: 'abc',
        answers: { tone: '', audience: 5, colour: 'red', wordCount: 'many' },
      }).sort(),
    ).toEqual(
      [
        'agreement',
        'answers.audience',
        'answers.colour',
        'answers.tone',
        'answers.wordCount',
        'budget',
        'category',
        'code',
        'customDate',
        'description',
        'extraNotes',
        'status',
        'step',
        'timing',
        'title',
        'urgency',
      ].sort(),
    );
  });

  it('checks a partial edit together with the saved values', () => {
    const custom = { timing: TaskTiming.CUSTOM_DATE, customDate: new Date('2027-01-10T00:00:00Z') };
    expect(wrongFields({ timing: 'custom' })).toEqual(['customDate']);
    expect(wrongFields({ customDate: null }, custom)).toEqual(['customDate']);
    expect(wrongFields({ answers: null })).toEqual([
      'answers.writingKind',
      'answers.audience',
      'answers.tone',
    ]);
    expect(wrongFields({ answers: 'x' })).toEqual(['answers']);
    // 30 characters is enough for writing, "Something Else" needs 50.
    const other = { taskCategory: TaskCategory.SOMETHING_ELSE, categoryAnswers: {} as never };
    expect(wrongFields({ description: 'x'.repeat(30) })).toEqual([]);
    expect(wrongFields({ description: 'x'.repeat(49) }, other)).toEqual(['description']);
  });

  it('a saved date that has passed blocks only a change of the timing or the date', () => {
    const past = { timing: TaskTiming.CUSTOM_DATE, customDate: new Date('2026-12-01T00:00:00Z') };
    expect(plan({ extraNotes: 'More' }, past)).toEqual({
      data: { extraNotes: 'More' },
      fields: ['extraNotes'],
      errors: [],
    });
    expect(wrongFields({ timing: 'custom', customDate: '2026-12-01' }, past)).toEqual([]);
    expect(wrongFields({ customDate: '2026-12-02' }, past)).toEqual(['customDate']);
    expect(wrongFields({ timing: 'custom' }, { ...past, timing: null })).toEqual(['customDate']);
    expect(wrongFields({ timing: '24h' }, past)).toEqual([]);
  });

  describe('the deadline', () => {
    it('is counted from now in the time zone saved on the task', () => {
      expect(plan({ timing: '24h' }).data).toMatchObject({
        timing: 'WITHIN_24_HOURS',
        deadlineAt: new Date('2026-12-26T10:00:00.000Z'),
        deadlineDate: new Date('2026-12-26T00:00:00Z'),
        timelineType: 'DEADLINE',
        clientTimeZone: 'America/New_York',
      });
      expect(plan({ timing: '2_3_days' }).data.deadlineAt).toEqual(
        new Date('2026-12-29T04:59:59.000Z'), // 23:59:59 on the 28th in New York
      );
    });

    it.each([
      ['Asia/Tokyo', 'Asia/Tokyo', '2027-01-15T14:59:59.000Z'],
      ['Nowhere/City', 'Asia/Kolkata', '2027-01-15T18:29:59.000Z'],
      ['America/New_York', 'America/New_York', '2027-01-16T04:59:59.000Z'],
    ])('uses the sent time zone %s', (timeZone, saved, at) => {
      const { data, fields } = plan({ timing: 'custom', customDate: '2027-01-15', timeZone });
      expect(data).toMatchObject({ clientTimeZone: saved, deadlineAt: new Date(at) });
      expect(fields.includes('timeZone')).toBe(saved !== 'America/New_York');
    });

    it('is worked out again when only the custom date changes', () => {
      const saved = {
        timing: TaskTiming.CUSTOM_DATE,
        customDate: new Date('2027-01-10T00:00:00Z'),
      };
      expect(plan({ customDate: '2027-01-15' }, saved).data.deadlineAt).toEqual(
        new Date('2027-01-16T04:59:59.000Z'),
      );
    });

    it('stays when neither changes, even with the same timing or another time zone sent', () => {
      const body = { timing: '24h', timeZone: 'Asia/Tokyo', extraNotes: 'More' };
      const { data, fields } = plan(body, { timing: TaskTiming.WITHIN_24_HOURS });
      expect(data).toEqual({ extraNotes: 'More' });
      expect(fields).toEqual(['extraNotes']);
    });
  });

  it('takes out characters the database cannot store', () => {
    expect(plan({ extraNotes: 'a\0b\ud83d', answers: { audience: 'c\0d' } }).data).toMatchObject({
      extraNotes: 'ab\ufffd',
      categoryAnswers: { audience: 'cd' },
    });
  });

  it('a task of the old form has no category or agreement, and is checked as "Something Else"', () => {
    const old = { taskCategory: null, categoryAnswers: null as never, timing: null };
    expect(plan({ extraNotes: 'More', timing: 'none' }, old).errors).toEqual([
      { field: 'description', reason: expect.any(String) }, // too short for "Something Else"
    ]);
    expect(plan({ description: 'x'.repeat(50) }, old).errors).toEqual([]);
  });
});

describe('ProjectEditService', () => {
  let task: Task;
  let calls: string[];
  let lines: string[];
  const step = <T>(name: string, value: () => T) =>
    jest.fn((..._args: unknown[]) => {
      calls.push(name);
      return Promise.resolve(value());
    });
  let tx: {
    $queryRaw: jest.Mock;
    project: { findUniqueOrThrow: jest.Mock; update: jest.Mock };
    auditLog: { create: jest.Mock };
  };
  let $transaction: jest.Mock;
  let files: Record<'removeFiles' | 'attachUploads' | 'checkTaskLimits', jest.Mock>;
  let deleteMany: jest.Mock;
  let ownTask: jest.Mock;
  let service: ProjectEditService;

  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
    task = { ...TASK };
    calls = [];
    lines = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((...parts: unknown[]) => void lines.push(JSON.stringify(parts)));
    }
    tx = {
      $queryRaw: step('lock', () => [{ id: ID }]),
      project: { findUniqueOrThrow: step('read', () => task), update: step('update', () => ({})) },
      auditLog: { create: step('audit', () => ({})) },
    };
    $transaction = jest.fn(async (run: (client: typeof tx) => Promise<unknown>) => {
      const result = await run(tx);
      calls.push('commit');
      return result;
    });
    files = {
      removeFiles: step('remove', () => ['task-files/key-a']),
      attachUploads: step('attach', () => undefined),
      checkTaskLimits: step('limits', () => undefined),
    };
    deleteMany = step('delete', () => []);
    ownTask = jest.fn().mockResolvedValue({ id: ID, status: ProjectStatus.AWAITING_QUOTE });
    service = new ProjectEditService(
      { $transaction } as never,
      { ownTask } as never,
      files as never,
      { deleteMany } as never,
      { getDetails: step('details', () => DETAILS) } as never,
      { notifyProjectChanged: step('chat', () => undefined) } as never,
    );
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('locks first, saves in the transaction, and deletes stored files only after it', async () => {
    const body = { extraNotes: 'More', fileIds: [FILE_B.toUpperCase(), FILE_B] };
    await expect(service.edit(USER, ID, body)).resolves.toBe(DETAILS);
    expect(calls).toEqual([
      'lock',
      'read',
      'remove',
      'attach',
      'limits',
      'update',
      'audit',
      'commit',
      'delete',
      'chat',
      'details',
    ]);
    expect($transaction.mock.calls[0][1]).toMatchObject({ isolationLevel: 'ReadCommitted' });
    expect(files.removeFiles).toHaveBeenCalledWith(tx, ID, [FILE_A]);
    expect(files.attachUploads).toHaveBeenCalledWith(tx, USER.sub, ID, [FILE_B]);
    expect(deleteMany).toHaveBeenCalledWith(['task-files/key-a']);
    expect(tx.auditLog.create.mock.calls[0][0]).toEqual({
      data: {
        actorId: USER.sub,
        role: 'CLIENT',
        action: 'PROJECT_EDITED',
        targetType: 'project',
        targetId: ID,
        afterJson: { fields: ['extraNotes', 'fileIds'] },
      },
    });
  });

  it.each([
    [ProjectStatus.AWAITING_PAYMENT, HAS_QUOTE],
    [ProjectStatus.IN_PROGRESS, HAS_QUOTE],
    [ProjectStatus.IN_REVIEW, HAS_QUOTE],
    [ProjectStatus.DELIVERED, HAS_QUOTE],
    [ProjectStatus.REVISION_REQUESTED, HAS_QUOTE],
    [ProjectStatus.COMPLETED, TASK_CLOSED],
    [ProjectStatus.CANCELLED, TASK_CLOSED],
  ])('trusts the status read under the lock: %s is refused', async (status, message) => {
    task.status = status;
    await expect(service.edit(USER, ID, { extraNotes: 'More' })).rejects.toMatchObject({
      status: 409,
      message,
    });
    expect(calls).toEqual(['lock', 'read']);
  });

  it('puts wrong files and wrong fields in one answer and saves nothing', async () => {
    const problem = { field: 'fileIds', reason: 'nope' };
    files.attachUploads.mockRejectedValue(new BadRequestException({ errors: [problem] }));
    const error = await service
      .edit(USER, ID, { urgency: 'now', fileIds: [FILE_B] })
      .catch((e: BadRequestException) => e.getResponse());
    expect(error).toEqual({
      message: 'Some fields are not valid',
      errors: [{ field: 'urgency', reason: expect.any(String) }, problem],
    });
    expect(calls).toEqual(['lock', 'read', 'remove']);
  });

  it.each([['x'], [{}], [[1]], [[null]], [5]])('refuses fileIds %j', async (fileIds) => {
    await expect(service.edit(USER, ID, { fileIds })).rejects.toMatchObject({
      response: { errors: [{ field: 'fileIds', reason: 'must be a list of file ids' }] },
    });
  });

  it.each([[null], [''], [[]]])('fileIds %j removes every file', async (fileIds) => {
    await service.edit(USER, ID, { fileIds });
    expect(files.removeFiles).toHaveBeenCalledWith(tx, ID, [FILE_A]);
  });

  it('an edit that changes nothing saves, records and announces nothing', async () => {
    await expect(service.edit(USER, ID, { fileIds: [FILE_A], title: TASK.title })).resolves.toBe(
      DETAILS,
    );
    expect(calls).toEqual(['lock', 'read', 'commit', 'details']);
  });

  it.each([[undefined], [null], [[]], ['text']])('refuses the body %j', async (body) => {
    await expect(service.edit(USER, ID, body)).rejects.toMatchObject({ status: 400 });
    expect(calls).toEqual([]);
  });

  it('hides a database error, keeps the files, and logs no text', async () => {
    tx.auditLog.create.mockRejectedValue(new Error('row has my secret text'));
    const body = { extraNotes: 'my secret text', fileIds: [] };
    await expect(service.edit(USER, ID, body)).rejects.toMatchObject({
      status: 500,
      message: 'could not save the changes, please try again',
    });
    expect(deleteMany).not.toHaveBeenCalled();
    expect(calls).not.toContain('chat');
    expect(lines).toHaveLength(1);
    expect(lines.join()).not.toContain('secret');
  });

  it('a stored file that cannot be deleted does not fail the edit, and is logged', async () => {
    deleteMany.mockResolvedValue(['task-files/key-a']);
    await expect(service.edit(USER, ID, { fileIds: [] })).resolves.toBe(DETAILS);
    expect(lines.join()).toContain('edit.storage.delete');
    expect(lines.join()).not.toContain('key-a');
  });
});
