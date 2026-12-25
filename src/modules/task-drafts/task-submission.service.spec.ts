import {
  ForbiddenException,
  NotFoundException,
  InternalServerErrorException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  ProjectStatus,
  ProjectUrgency,
  TaskCategory,
  TaskTiming,
  WorkCategory,
} from '@prisma/client';
import { PrismaService } from '../../database/prisma/prisma.service';
import { ChatLifecycleService } from '../chat/chat-lifecycle.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { DraftIdentityService } from './draft-identity.service';
import { DraftStorageService } from './draft-storage.service';
import {
  DEFAULT_TIME_ZONE,
  Deadline,
  addDays,
  dayOf,
  endOfLocalDay,
  localDay,
  resolveTimeZone,
  taskDeadline,
} from './task-deadline';
import { TASK_CATEGORIES } from './task-form.catalog';
import {
  SUBMIT_FAILED,
  TaskSubmissionService,
  WORK_CATEGORY_FOR,
  taskTitle,
  toTaskResponse,
} from './task-submission.service';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe('task title (AD-7, AC10, spec 7.8)', () => {
  it('uses the first sentence when it has 4 to 80 characters', () => {
    expect(
      taskTitle('Write a blog post about solar. It should be 1500 words.', 'Writing & Content'),
    ).toBe('Write a blog post about solar.');
    expect(taskTitle('Fix it! The login page is broken on Safari.', 'IT & Software')).toBe(
      'Fix it!',
    );
    expect(taskTitle('No full stop at all in this one', 'Design')).toBe(
      'No full stop at all in this one',
    );
    expect(taskTitle('A'.repeat(80), 'Design')).toBe('A'.repeat(80));
  });

  it('does not end a sentence on a dot inside a word or number', () => {
    expect(
      taskTitle('Update example.com to version 2.5 today. Then test it.', 'IT & Software'),
    ).toBe('Update example.com to version 2.5 today.');
  });

  it('cuts a sentence longer than 80 characters to 77 plus "..."', () => {
    const title = taskTitle('B'.repeat(81), 'Design');
    expect(title).toBe(`${'B'.repeat(77)}...`);
    expect(title).toHaveLength(80);
  });

  it('gives "<Category> task" when the first sentence has fewer than 4 characters', () => {
    expect(taskTitle('Hi. I need a logo for my bakery, with a cake in it.', 'Design')).toBe(
      'Design task',
    );
    expect(taskTitle('   ', 'Research & Business')).toBe('Research & Business task');
  });

  it('counts characters, not bytes, so Hindi and emoji are not cut in half', () => {
    const hindi = 'क'.repeat(90);
    expect(Array.from(taskTitle(hindi, 'Design'))).toHaveLength(80);
    expect(taskTitle('😀😀😀😀', 'Design')).toBe('😀😀😀😀');
  });

  it('turns line breaks and runs of spaces into one space', () => {
    expect(taskTitle('Make   a\nposter\tfor us.\nMore text.', 'Design')).toBe(
      'Make a poster for us.',
    );
  });
});

describe("task deadline in the client's time zone (AD-9, spec 7.9, 7.21, 7.22)", () => {
  const NY = 'America/New_York';
  const iso = (d: Deadline | null) =>
    d && { at: d.at.toISOString(), date: d.date.toISOString().slice(0, 10) };

  it('AC1: New York, "2 to 3 days" at 2 PM on 23 Dec ends 26 Dec 23:59:59 New York, 27 Dec 10:29 in India', () => {
    const now = new Date('2026-12-23T19:00:00Z'); // 2 PM in New York
    const d = taskDeadline(TaskTiming.TWO_TO_THREE_DAYS, null, NY, now);
    expect(iso(d)).toEqual({ at: '2026-12-27T04:59:59.000Z', date: '2026-12-26' });
    const inIndia = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(d!.at);
    expect(inIndia).toBe('27 Dec 2026, 10:29');
  });

  it('AC2: "Within 24 hours" is exactly 24 hours after submission', () => {
    const now = new Date('2026-12-23T19:00:00.123Z');
    const d = taskDeadline(TaskTiming.WITHIN_24_HOURS, null, NY, now);
    expect(d!.at.getTime() - now.getTime()).toBe(24 * 60 * 60 * 1000);
    expect(iso(d)!.date).toBe('2026-12-24'); // the day it falls on in New York
  });

  it('AC3: "Within a week" ends 23:59:59 local, across the US daylight saving change (14 Mar 2027)', () => {
    const now = new Date('2027-03-10T18:00:00Z'); // 10 AM PST in Los Angeles
    const d = taskDeadline(TaskTiming.WITHIN_A_WEEK, null, 'America/Los_Angeles', now);
    expect(iso(d)).toEqual({ at: '2027-03-18T06:59:59.000Z', date: '2027-03-17' }); // PDT, UTC-7
  });

  it('AC3: a custom date ends 23:59:59 on that day in the client zone, also on daylight saving days', () => {
    const custom = (day: string, zone: string) =>
      iso(taskDeadline(TaskTiming.CUSTOM_DATE, new Date(`${day}T00:00:00Z`), zone));
    expect(custom('2027-03-14', NY)).toEqual({
      at: '2027-03-15T03:59:59.000Z',
      date: '2027-03-14',
    });
    expect(custom('2027-11-07', NY)).toEqual({
      at: '2027-11-08T04:59:59.000Z',
      date: '2027-11-07',
    });
    // Sydney leaves daylight saving at 3 AM on 4 Apr 2027 (+11 to +10): 3 Apr ends while still +11.
    expect(custom('2027-04-03', 'Australia/Sydney')).toEqual({
      at: '2027-04-03T12:59:59.000Z',
      date: '2027-04-03',
    });
    expect(custom('2027-01-01', 'Europe/London')).toEqual({
      at: '2027-01-01T23:59:59.000Z',
      date: '2027-01-01',
    });
    expect(custom('2027-01-01', 'Asia/Kolkata')).toEqual({
      at: '2027-01-01T18:29:59.000Z',
      date: '2027-01-01',
    });
  });

  it('counts from the client day: late night in New York, a year end in Sydney, a month end, and India', () => {
    const three = (now: string, zone: string) =>
      iso(taskDeadline(TaskTiming.TWO_TO_THREE_DAYS, null, zone, new Date(now)));
    // 23:30 on 23 Dec in New York (already 24 Dec in UTC)
    expect(three('2026-12-24T04:30:00Z', NY)!.date).toBe('2026-12-26');
    // 10 AM on 31 Dec in Sydney (still 30 Dec in UTC)
    expect(three('2026-12-30T23:00:00Z', 'Australia/Sydney')).toEqual({
      at: '2027-01-03T12:59:59.000Z',
      date: '2027-01-03',
    });
    expect(three('2027-01-29T15:00:00Z', NY)!.date).toBe('2027-02-01');
    // 00:39 on 24 Dec in India (still 23 Dec in UTC)
    expect(three('2026-12-23T19:09:00Z', 'Asia/Kolkata')).toEqual({
      at: '2026-12-27T18:29:59.000Z',
      date: '2026-12-27',
    });
  });

  it('AC4: "No fixed deadline" has none', () => {
    expect(
      taskDeadline(TaskTiming.NO_FIXED_DEADLINE, new Date('2027-02-14T00:00:00Z'), NY),
    ).toBeNull();
    expect(taskDeadline(null, null, NY)).toBeNull();
  });

  it('AC6 (7.22): a missing or unknown time zone means India time, and never throws', () => {
    expect(resolveTimeZone('America/New_York')).toBe('America/New_York');
    expect(resolveTimeZone('  Europe/London ')).toBe('Europe/London');
    for (const bad of [
      undefined,
      null,
      '',
      '   ',
      'Mars/Olympus',
      'not a zone',
      42,
      {},
      ['Asia/Tokyo'],
      'A'.repeat(65),
    ]) {
      expect(resolveTimeZone(bad)).toBe(DEFAULT_TIME_ZONE);
    }
    expect(DEFAULT_TIME_ZONE).toBe('Asia/Kolkata');
  });

  it('AC8: the day the client picked ends 23:59:59 in their zone; no real day means no deadline', () => {
    const custom = (date: Date | null, zone: string) =>
      taskDeadline(TaskTiming.CUSTOM_DATE, date, zone);
    const picked = new Date('2026-12-26T00:00:00.000Z');
    expect(custom(picked, NY)!.at.toISOString()).toBe('2026-12-27T04:59:59.000Z');
    expect(custom(picked, 'Asia/Kolkata')!.at.toISOString()).toBe('2026-12-26T18:29:59.000Z');
    for (const none of [null, new Date('next week')]) {
      expect(custom(none, NY)).toBeNull();
    }
  });

  it('helpers: day arithmetic and reading days', () => {
    expect(addDays({ year: 2028, month: 2, day: 28 }, 1)).toEqual({
      year: 2028,
      month: 2,
      day: 29,
    });
    expect(dayOf(new Date('2028-02-29T00:00:00.000Z'))).toEqual({ year: 2028, month: 2, day: 29 });
    expect(dayOf(null)).toBeNull();
    expect(localDay(new Date('2026-12-24T04:30:00Z'), NY)).toEqual({
      year: 2026,
      month: 12,
      day: 23,
    });
    expect(endOfLocalDay({ year: 2026, month: 6, day: 1 }, 'UTC').toISOString()).toBe(
      '2026-06-01T23:59:59.000Z',
    );
  });
});

describe('old category column (AD-7, AC9)', () => {
  it('maps all 8 categories exactly as the ticket says', () => {
    expect(WORK_CATEGORY_FOR).toEqual({
      WRITING_CONTENT: WorkCategory.CONTENT_WRITING,
      DESIGN: WorkCategory.GRAPHIC_DESIGN,
      CREATIVE_MEDIA: WorkCategory.VIDEO_EDITING,
      IT_SOFTWARE: WorkCategory.WEBSITE_DEVELOPMENT,
      AI_AUTOMATION: WorkCategory.AI_AUTOMATION,
      MARKETING: WorkCategory.DIGITAL_MARKETING,
      RESEARCH_BUSINESS: WorkCategory.OTHER,
      SOMETHING_ELSE: WorkCategory.OTHER,
    });
    expect(Object.keys(WORK_CATEGORY_FOR).sort()).toEqual(
      TASK_CATEGORIES.map((c) => c.category).sort(),
    );
  });
});

describe('task answer (AD-7, AC14, spec 7.12)', () => {
  it('has only the task fields: no supervisor, budget, cost or margin', () => {
    const response = toTaskResponse({
      id: '11111111-1111-4111-8111-111111111111',
      projectCode: 'AX-ABC123',
      title: 'Make a logo.',
      status: ProjectStatus.AWAITING_QUOTE,
      taskCategory: TaskCategory.DESIGN,
      outcomeDescription: 'Make a logo. For my bakery, please, with a cake in it.',
      categoryAnswers: { design_type: 'logo' },
      extraNotes: null,
      timing: TaskTiming.TWO_TO_THREE_DAYS,
      customDate: null,
      deadlineDate: day('2026-12-27'),
      deadlineAt: new Date('2026-12-27T18:29:59.000Z'),
      clientTimeZone: 'Asia/Kolkata',
      urgency: ProjectUrgency.STANDARD,
      termsAcceptedAt: new Date('2026-12-24T05:00:00.000Z'),
      termsVersion: 't1',
      refundPolicyVersion: 'r1',
      createdAt: new Date('2026-12-24T05:00:01.000Z'),
      attachments: [{ id: 'a1', fileName: 'brief.pdf', fileType: 'application/pdf', fileSize: 10 }],
    });
    expect(Object.keys(response).sort()).toEqual(
      [
        'agreement',
        'answers',
        'category',
        'createdAt',
        'clientTimeZone',
        'customDate',
        'deadline',
        'deadlineAt',
        'description',
        'extraNotes',
        'files',
        'id',
        'projectCode',
        'status',
        'timing',
        'title',
        'urgency',
      ].sort(),
    );
    expect(response).toMatchObject({
      category: 'design',
      timing: '2_3_days',
      deadline: '2026-12-27',
      deadlineAt: '2026-12-27T18:29:59.000Z',
      clientTimeZone: 'Asia/Kolkata',
      urgency: 'standard',
      files: [{ id: 'a1', name: 'brief.pdf', type: 'application/pdf', sizeBytes: 10 }],
      agreement: {
        acceptedAt: '2026-12-24T05:00:00.000Z',
        termsVersion: 't1',
        refundPolicyVersion: 'r1',
      },
    });
  });
});

describe('TaskSubmissionService failures', () => {
  const user = { sub: '22222222-2222-4222-8222-222222222222', email: 'c@x.in', role: 'CLIENT' };
  const draftId = '33333333-3333-4333-8333-333333333333';
  const taskId = '44444444-4444-4444-8444-444444444444';
  const config = new ConfigService({ JWT_SECRET: 'x'.repeat(40), api: { prefix: 'api/v1' } });

  function build(overrides: {
    transaction?: jest.Mock;
    notification?: jest.Mock;
    chat?: jest.Mock;
    openTask?: jest.Mock;
    file?: { id: string } | null;
  }) {
    const task = {
      id: taskId,
      projectCode: 'AX-ABC123',
      title: 'Task',
      status: ProjectStatus.AWAITING_QUOTE,
      taskCategory: TaskCategory.DESIGN,
      outcomeDescription: 'x',
      categoryAnswers: {},
      extraNotes: null,
      timing: TaskTiming.NO_FIXED_DEADLINE,
      customDate: null,
      deadlineDate: null,
      urgency: ProjectUrgency.STANDARD,
      termsAcceptedAt: null,
      termsVersion: null,
      refundPolicyVersion: null,
      createdAt: new Date(),
      attachments: [],
    };
    const prisma = {
      $transaction: overrides.transaction ?? jest.fn().mockResolvedValue({ created: true, taskId }),
      project: { findUniqueOrThrow: jest.fn().mockResolvedValue(task) },
      projectAttachment: { findFirst: jest.fn().mockResolvedValue(overrides.file ?? null) },
      notification: { create: overrides.notification ?? jest.fn().mockResolvedValue({}) },
    };
    const identity = {
      findCurrent: jest.fn().mockResolvedValue({ id: draftId }),
      clearKey: jest.fn(),
    };
    const chat = { onProjectEvent: overrides.chat ?? jest.fn().mockResolvedValue(undefined) };
    const service = new TaskSubmissionService(
      prisma as unknown as PrismaService,
      identity as unknown as DraftIdentityService,
      {} as DraftStorageService,
      chat as unknown as ChatLifecycleService,
      new JwtService(),
      { openTask: overrides.openTask } as unknown as ProjectAccessService,
      config,
    );
    return { service, prisma, identity, chat };
  }

  it('AC22 (7.20): a failing notification and a failing chat line do not undo the task', async () => {
    const { service, chat } = build({
      notification: jest.fn().mockRejectedValue(new Error('db down')),
      chat: jest.fn().mockRejectedValue(new Error('chat down')),
    });
    const result = await service.submit({ user, key: 'k', keyHash: 'h' }, {} as never);
    expect(result.created).toBe(true);
    expect(result.task.id).toBe(taskId);
    expect(chat.onProjectEvent).toHaveBeenCalledWith(taskId, 'task_submitted', {
      eventId: `task_submitted:${taskId}`,
    });
  });

  it('AC19 (7.17): a database failure gives a "try again" error and keeps the draft key cookie', async () => {
    const { service, identity } = build({
      transaction: jest.fn().mockRejectedValue(new Error('connection lost')),
    });
    await expect(service.submit({ user, key: 'k', keyHash: 'h' }, {} as never)).rejects.toEqual(
      new InternalServerErrorException(SUBMIT_FAILED),
    );
    expect(identity.clearKey).not.toHaveBeenCalled();
  });

  it('a repeat that finds the task does not send the notification or chat line again', async () => {
    const notification = jest.fn();
    const chat = jest.fn();
    const { service } = build({
      transaction: jest.fn().mockResolvedValue({ created: false, taskId }),
      notification,
      chat,
    });
    const result = await service.submit({ user }, {} as never);
    expect(result.created).toBe(false);
    expect(notification).not.toHaveBeenCalled();
    expect(chat).not.toHaveBeenCalled();
  });

  it('AD-13 AC13: who gets a file link is decided by ProjectAccessService.openTask', async () => {
    const fileId = '55555555-5555-4555-8555-555555555555';
    for (const refusal of [new NotFoundException('task not found'), new ForbiddenException()]) {
      const openTask = jest.fn().mockRejectedValue(refusal);
      const { service, prisma } = build({ openTask, file: { id: fileId } });
      await expect(service.createFileLink(user, taskId, fileId)).rejects.toBe(refusal);
      expect(openTask).toHaveBeenCalledWith(user, taskId);
      expect(prisma.projectAttachment.findFirst).not.toHaveBeenCalled();
    }
    const openTask = jest.fn().mockResolvedValue({ id: taskId });
    const { service, prisma } = build({ openTask, file: { id: fileId } });
    const link = await service.createFileLink(user, taskId, fileId);
    expect(link.url).toMatch(/^\/api\/v1\/tasks\/files\/download\?token=/);
    expect(prisma.projectAttachment.findFirst.mock.calls[0][0].where).toMatchObject({
      id: fileId,
      projectId: taskId,
    });
  });

  it('AC15 (7.13): a wrong, other-purpose or garbage link token gives "file not found"', async () => {
    const { service } = build({});
    const other = await new JwtService().signAsync(
      { purpose: 'draft-file', fileId: taskId },
      { secret: 'x'.repeat(40) },
    );
    for (const token of [undefined, '', 'abc', other, ['a', 'b'], 'x'.repeat(3000)]) {
      await expect(service.openFileByToken(token)).rejects.toBeInstanceOf(NotFoundException);
    }
  });
});
