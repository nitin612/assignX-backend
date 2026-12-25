import { ProjectStatus, Role, TaskCategory, TaskTiming } from '@prisma/client';
import {
  allowedActions,
  PROJECT_DETAILS_SELECT,
  toProjectDetails,
} from './project-details.service';

type Row = Parameters<typeof toProjectDetails>[0];
const NOW = new Date('2026-12-25T10:00:00.000Z');

const ROW: Row = {
  id: 'p1',
  projectCode: 'AX-4B9F21',
  clientId: 'client-1',
  title: 'Bakery blog',
  status: ProjectStatus.AWAITING_QUOTE,
  taskCategory: TaskCategory.WRITING_CONTENT,
  outcomeDescription: 'Write a blog',
  extraNotes: null,
  categoryAnswers: { tone: 'Formal', writingKind: 'Script', oldQuestion: 'kept' },
  urgency: 'EXPRESS',
  timing: TaskTiming.CUSTOM_DATE,
  customDate: new Date('2027-01-15T00:00:00.000Z'),
  deadlineAt: new Date('2027-01-16T04:59:59.000Z'),
  clientTimeZone: 'America/New_York',
  termsAcceptedAt: NOW,
  termsVersion: 'tos-1',
  refundPolicyVersion: 'refund-1',
  quoteAmountMinor: null,
  quoteCurrency: null,
  quoteNote: null,
  quoteExpiresAt: null,
  quoteVersion: 0,
  paidAt: null,
  cancelledAt: null,
  cancelReason: null,
  createdAt: NOW,
  updatedAt: NOW,
  attachments: [],
};
const reader = { sub: 'client-1', role: Role.CLIENT, email: 'x@test.dev' };
const details = (over: Partial<Row> = {}) =>
  toProjectDetails({ ...ROW, ...over }, { user: reader, hasUnread: false, now: NOW });

describe('project details', () => {
  it('AC10: answers follow the form order and carry the question name', () => {
    expect(details().brief.answers).toEqual([
      { key: 'writingKind', label: 'What kind of writing', value: 'Script' },
      { key: 'tone', label: 'Tone', value: 'Formal' },
      // A question that left the form keeps its answer, with the key as its name.
      { key: 'oldQuestion', label: 'oldQuestion', value: 'kept' },
    ]);
    for (const bad of [null, [], 'text', 3]) {
      expect(details({ categoryAnswers: bad }).brief.answers).toEqual([]);
    }
  });

  it('AC10: timing and custom date come back as the form sends them', () => {
    expect(details().brief).toMatchObject({
      timing: 'custom',
      customDate: '2027-01-15',
      deadlineUtc: '2027-01-16T04:59:59.000Z',
      clientTimeZone: 'America/New_York',
      urgency: 'EXPRESS',
    });
    expect(
      details({ timing: null, customDate: null, deadlineAt: null, clientTimeZone: null }).brief,
    ).toMatchObject({ timing: 'none', customDate: null, deadlineUtc: null, clientTimeZone: null });
  });

  it('AC9: a task without a form category is "Something Else"', () => {
    expect(details().category).toEqual({ slug: 'writing', name: 'Writing & Content' });
    expect(details({ taskCategory: null }).category).toEqual({
      slug: 'other',
      name: 'Something Else',
    });
  });

  it('AC13: the quote is null until one exists, and expires at its time', () => {
    expect(details().quote).toBeNull();
    const quote = { quoteAmountMinor: 0, quoteCurrency: 'INR' as const, quoteVersion: 2 };
    expect(details(quote).quote).toEqual({
      amountMinor: 0,
      currency: 'INR',
      note: null,
      expiresAt: null,
      expired: false,
      version: 2,
    });
    expect(details({ ...quote, quoteExpiresAt: NOW }).quote?.expired).toBe(true);
    expect(details({ ...quote, quoteExpiresAt: new Date(NOW.getTime() + 1) }).quote?.expired).toBe(
      false,
    );
  });

  it('AC13: cancellation only on a cancelled task; the later parts are always null', () => {
    expect(details({ cancelledAt: NOW })).toMatchObject({
      cancellation: null,
      payment: null,
      progress: null,
      delivery: null,
      completion: null,
    });
    const cancelled = { status: ProjectStatus.CANCELLED, cancelledAt: NOW };
    expect(details(cancelled).cancellation).toEqual({
      cancelledAt: NOW.toISOString(),
      reason: null,
    });
    expect(details({ ...cancelled, cancelReason: 'Not needed' }).cancellation).toEqual({
      cancelledAt: NOW.toISOString(),
      reason: 'Not needed',
    });
  });

  it('AC12: actions by status, for the owner', () => {
    const expected: Partial<Record<ProjectStatus, string[]>> = {
      UNDER_REVIEW: ['edit', 'cancel'],
      AWAITING_QUOTE: ['edit', 'cancel'],
      AWAITING_PAYMENT: ['cancel'],
    };
    for (const status of Object.values(ProjectStatus)) {
      const task = { clientId: 'client-1', status, paidAt: null };
      expect(allowedActions(reader, task)).toEqual(expected[status] ?? []);
    }
    const paid = { clientId: 'client-1', status: ProjectStatus.AWAITING_PAYMENT, paidAt: NOW };
    expect(allowedActions(reader, paid)).toEqual([]);
  });

  it('AC12: staff get an empty list, and a founder only acts on their own task', () => {
    const task = { clientId: 'client-1', status: ProjectStatus.AWAITING_QUOTE, paidAt: null };
    for (const role of [Role.QQD, Role.SUPPORT, Role.ADMIN, Role.SUPERVISOR]) {
      expect(allowedActions({ ...reader, role }, task)).toEqual([]);
    }
    const founder = { ...reader, role: Role.FOUNDER };
    expect(allowedActions(founder, task)).toEqual(['edit', 'cancel']);
    expect(allowedActions({ ...founder, sub: 'founder' }, task)).toEqual([]);
  });

  it('AC14: the query never reads an internal column', () => {
    const allowed = Object.keys(ROW).sort();
    expect(Object.keys(PROJECT_DETAILS_SELECT).sort()).toEqual(allowed);
    expect(Object.keys(PROJECT_DETAILS_SELECT.attachments.select).sort()).toEqual([
      'createdAt',
      'fileName',
      'fileSize',
      'fileType',
      'id',
    ]);
  });
});
