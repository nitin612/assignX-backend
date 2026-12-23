import { NotFoundException, InternalServerErrorException } from '@nestjs/common';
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
import { DraftIdentityService } from './draft-identity.service';
import { DraftStorageService } from './draft-storage.service';
import { indiaToday, taskDeadline } from './task-deadline';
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

describe('task deadline (AD-7, AC11, spec 7.9, India time)', () => {
  // 2026-12-24 20:00 UTC is already 2026-12-25 01:30 in India.
  const lateUtc = new Date('2026-12-24T20:00:00.000Z');
  const morningUtc = new Date('2026-12-24T05:00:00.000Z'); // 10:30 in India, same day

  it('counts from the day it is in India, not in UTC', () => {
    expect(indiaToday(lateUtc)).toEqual(day('2026-12-25'));
    expect(indiaToday(morningUtc)).toEqual(day('2026-12-24'));
    expect(indiaToday(new Date('2026-12-24T18:29:59.999Z'))).toEqual(day('2026-12-24'));
    expect(indiaToday(new Date('2026-12-24T18:30:00.000Z'))).toEqual(day('2026-12-25'));
  });

  it('adds 1, 3 or 7 days for the three fixed choices', () => {
    expect(taskDeadline(TaskTiming.WITHIN_24_HOURS, null, morningUtc)).toEqual(day('2026-12-25'));
    expect(taskDeadline(TaskTiming.TWO_TO_THREE_DAYS, null, morningUtc)).toEqual(day('2026-12-27'));
    expect(taskDeadline(TaskTiming.WITHIN_A_WEEK, null, morningUtc)).toEqual(day('2026-12-31'));
    expect(taskDeadline(TaskTiming.WITHIN_A_WEEK, null, lateUtc)).toEqual(day('2027-01-01'));
  });

  it('uses the chosen date for a custom date, and none for no fixed deadline', () => {
    expect(taskDeadline(TaskTiming.CUSTOM_DATE, day('2027-02-14'), morningUtc)).toEqual(
      day('2027-02-14'),
    );
    expect(taskDeadline(TaskTiming.NO_FIXED_DEADLINE, day('2027-02-14'), morningUtc)).toBeNull();
    expect(taskDeadline(null, null, morningUtc)).toBeNull();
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
        'customDate',
        'deadline',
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
