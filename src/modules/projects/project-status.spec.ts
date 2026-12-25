import { ProjectStatus } from '@prisma/client';
import {
  CANCELLABLE_STATUSES,
  EDITABLE_STATUSES,
  quickAction,
  statusLabel,
  toWireStatus,
} from './project-status';

describe('project status (AC9, spec 5.3 and 5.13)', () => {
  it.each([
    ['UNDER_REVIEW', 'awaiting_quote', 'Preparing your quote', 'view'],
    ['AWAITING_QUOTE', 'awaiting_quote', 'Preparing your quote', 'view'],
    ['AWAITING_PAYMENT', 'awaiting_payment', 'Quote ready', 'pay_now'],
    ['IN_PROGRESS', 'in_progress', 'In progress', 'view'],
    ['REVISION_REQUESTED', 'in_progress', 'In progress', 'view'],
    ['IN_REVIEW', 'in_review', 'Final checks', 'view'],
    ['DELIVERED', 'delivered', 'Ready for your approval', 'review'],
    ['COMPLETED', 'completed', 'Completed', 'view'],
    ['CANCELLED', 'cancelled', 'Cancelled', 'view'],
  ] as const)('%s is sent as %s, "%s", with the action %s', (status, wire, label, action) => {
    expect(toWireStatus(status)).toBe(wire);
    expect(statusLabel(status)).toBe(label);
    expect(quickAction(status)).toBe(action);
  });

  it('covers every status except DRAFT, which is not a task', () => {
    for (const status of Object.values(ProjectStatus)) {
      if (status === ProjectStatus.DRAFT) expect(() => toWireStatus(status)).toThrow();
      else expect(toWireStatus(status)).toEqual(expect.any(String));
    }
  });

  it('AC12: edit only before a quote, cancel also while awaiting payment', () => {
    expect(EDITABLE_STATUSES).toEqual(['UNDER_REVIEW', 'AWAITING_QUOTE']);
    expect(CANCELLABLE_STATUSES).toEqual(['UNDER_REVIEW', 'AWAITING_QUOTE', 'AWAITING_PAYMENT']);
  });
});
