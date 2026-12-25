import { ProjectStatus } from '@prisma/client';

/** A DRAFT row is not a task, so it has no name in the app. */
type TaskStatus = Exclude<ProjectStatus, 'DRAFT'>;

export type WireStatus =
  | 'awaiting_quote'
  | 'awaiting_payment'
  | 'in_progress'
  | 'in_review'
  | 'delivered'
  | 'completed'
  | 'cancelled';

export type QuickAction = 'view' | 'pay_now' | 'review';

const WIRE_STATUS: Record<TaskStatus, WireStatus> = {
  UNDER_REVIEW: 'awaiting_quote',
  AWAITING_QUOTE: 'awaiting_quote',
  AWAITING_PAYMENT: 'awaiting_payment',
  IN_PROGRESS: 'in_progress',
  REVISION_REQUESTED: 'in_progress', // work spec 5.13
  IN_REVIEW: 'in_review',
  DELIVERED: 'delivered',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
};

/** Work spec 5.3. */
const PRESENTATION: Record<WireStatus, { label: string; quickAction: QuickAction }> = {
  awaiting_quote: { label: 'Preparing your quote', quickAction: 'view' },
  awaiting_payment: { label: 'Quote ready', quickAction: 'pay_now' },
  in_progress: { label: 'In progress', quickAction: 'view' },
  in_review: { label: 'Final checks', quickAction: 'view' },
  delivered: { label: 'Ready for your approval', quickAction: 'review' },
  completed: { label: 'Completed', quickAction: 'view' },
  cancelled: { label: 'Cancelled', quickAction: 'view' },
};

/** Statuses in which the client can edit the task (work spec 7.1). */
export const EDITABLE_STATUSES: readonly ProjectStatus[] = [
  ProjectStatus.UNDER_REVIEW,
  ProjectStatus.AWAITING_QUOTE,
];

/** Statuses in which the client can cancel the task, while nothing is paid (work spec 8.1). */
export const CANCELLABLE_STATUSES: readonly ProjectStatus[] = [
  ProjectStatus.UNDER_REVIEW,
  ProjectStatus.AWAITING_QUOTE,
  ProjectStatus.AWAITING_PAYMENT,
];

/** The status name the app uses. Throws for DRAFT: filter drafts out before calling this. */
export function toWireStatus(status: ProjectStatus): WireStatus {
  if (status === ProjectStatus.DRAFT) throw new Error('A draft is not a task');
  return WIRE_STATUS[status];
}

export function statusLabel(status: ProjectStatus): string {
  return PRESENTATION[toWireStatus(status)].label;
}

export function quickAction(status: ProjectStatus): QuickAction {
  return PRESENTATION[toWireStatus(status)].quickAction;
}
