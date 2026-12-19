import {
  DoerPayoutStatus,
  Prisma,
  ProjectDoerStatus,
  ProjectStatus,
  WorkCategory,
} from '@prisma/client';

/**
 * Doer-facing view of one assignment (docs/specs/doer-work.md §4).
 *
 * BR-001: built only from the doer's own `project_doers` row and the few project fields a
 * doer may see. Nothing the client wrote (title, descriptions, notes, revision reasons)
 * and nothing that identifies the client is ever selected.
 */
export const WORK_ITEM_SELECT = {
  id: true,
  projectId: true,
  discipline: true,
  payoutAmountInr: true,
  scopeNote: true,
  workingLink: true,
  status: true,
  payoutStatus: true,
  createdAt: true,
  updatedAt: true,
  project: {
    select: {
      projectCode: true,
      category: true,
      status: true,
      deadlineDate: true,
      updatedAt: true,
      supervisor: { select: { name: true } },
    },
  },
} satisfies Prisma.ProjectDoerSelect;

export type WorkItemRow = Prisma.ProjectDoerGetPayload<{ select: typeof WORK_ITEM_SELECT }>;

export type WorkBucket = 'active' | 'closed';

export type DoerStatus =
  | 'not_started'
  | 'in_progress'
  | 'submitted'
  | 'changes_requested'
  | 'awaiting_client'
  | 'approved'
  | 'cancelled'
  | 'removed';

export type DoerProjectStatus =
  'in_progress' | 'in_review' | 'delivered' | 'completed' | 'cancelled';

export type DoerPayoutState = 'pending' | 'queued' | 'paid' | 'withheld' | 'failed';

export interface WorkItem {
  id: string;
  projectId: string;
  projectCode: string;
  category: WorkCategory;
  discipline: string;
  doerStatus: DoerStatus;
  projectStatus: DoerProjectStatus;
  started: boolean;
  startedAt: string | null;
  workingLink: string | null;
  workingLinkReady: boolean;
  stageNote: string | null;
  progressPercent: number | null;
  qcBounceCount: number;
  lastBounceReason: string | null;
  revisionCount: number;
  revisionReason: string | null;
  payoutInrMinor: number;
  payoutStatus: DoerPayoutState;
  brief: string | null;
  deadlineUtc: string | null;
  supervisor: { firstName: string } | null;
  client: { label: 'Client' };
  requiredTraining: never[];
  createdAt: string;
  updatedAt: string;
}

/** Projects whose accepted parts are live work (spec 2.1). */
export const ACTIVE_PROJECT_STATUSES: ProjectStatus[] = [
  ProjectStatus.IN_PROGRESS,
  ProjectStatus.REVISION_REQUESTED,
  ProjectStatus.IN_REVIEW,
  ProjectStatus.DELIVERED,
];

/** Projects whose accepted parts are finished work (spec 2.2). */
export const CLOSED_PROJECT_STATUSES: ProjectStatus[] = [
  ProjectStatus.COMPLETED,
  ProjectStatus.CANCELLED,
];

/** The `project_doers` filter for one bucket. Always combine with the caller's `doerId`. */
export function bucketWhere(bucket: WorkBucket): Prisma.ProjectDoerWhereInput {
  if (bucket === 'active') {
    return {
      status: ProjectDoerStatus.ACCEPTED,
      project: { status: { in: ACTIVE_PROJECT_STATUSES } },
    };
  }
  return {
    OR: [
      { status: { in: [ProjectDoerStatus.COMPLETED, ProjectDoerStatus.REMOVED] } },
      {
        status: ProjectDoerStatus.ACCEPTED,
        project: { status: { in: CLOSED_PROJECT_STATUSES } },
      },
    ],
  };
}

/** Spec 4.1, first match wins. */
export function doerStatusOf(
  partStatus: ProjectDoerStatus,
  projectStatus: ProjectStatus,
): DoerStatus {
  if (partStatus === ProjectDoerStatus.REMOVED) return 'removed';
  if (projectStatus === ProjectStatus.CANCELLED) return 'cancelled';
  if (partStatus === ProjectDoerStatus.COMPLETED || projectStatus === ProjectStatus.COMPLETED) {
    return 'approved';
  }
  switch (projectStatus) {
    case ProjectStatus.DELIVERED:
      return 'awaiting_client';
    case ProjectStatus.IN_REVIEW:
      return 'submitted';
    case ProjectStatus.REVISION_REQUESTED:
      return 'changes_requested';
    default:
      // Nothing records a start yet (DO-009 lifecycle), so live work is "not started".
      return 'not_started';
  }
}

/** Spec 4.2. */
export function projectStatusOf(
  partStatus: ProjectDoerStatus,
  projectStatus: ProjectStatus,
): DoerProjectStatus {
  if (partStatus === ProjectDoerStatus.REMOVED) return 'cancelled';
  switch (projectStatus) {
    case ProjectStatus.IN_REVIEW:
      return 'in_review';
    case ProjectStatus.DELIVERED:
      return 'delivered';
    case ProjectStatus.COMPLETED:
      return 'completed';
    case ProjectStatus.CANCELLED:
      return 'cancelled';
    default:
      return partStatus === ProjectDoerStatus.COMPLETED ? 'completed' : 'in_progress';
  }
}

const PAYOUT_STATES: Record<DoerPayoutStatus, DoerPayoutState> = {
  [DoerPayoutStatus.PENDING]: 'pending',
  [DoerPayoutStatus.RELEASED]: 'queued',
  [DoerPayoutStatus.PAID]: 'paid',
  [DoerPayoutStatus.WITHHELD]: 'withheld',
  [DoerPayoutStatus.FAILED]: 'failed',
};

function firstName(name: string | null | undefined): string | null {
  const first = name?.trim().split(/\s+/)[0];
  return first ? first : null;
}

export function toWorkItem(row: WorkItemRow): WorkItem {
  const link = row.workingLink?.trim() || null;
  const supervisorFirst = firstName(row.project.supervisor?.name);
  const updated = row.project.updatedAt > row.updatedAt ? row.project.updatedAt : row.updatedAt;
  return {
    id: row.id,
    projectId: row.projectId,
    projectCode: row.project.projectCode,
    category: row.project.category,
    discipline: row.discipline,
    doerStatus: doerStatusOf(row.status, row.project.status),
    projectStatus: projectStatusOf(row.status, row.project.status),
    started: false,
    startedAt: null,
    workingLink: link,
    workingLinkReady: link !== null,
    stageNote: null,
    progressPercent: null,
    qcBounceCount: 0,
    lastBounceReason: null,
    revisionCount: 0,
    revisionReason: null,
    payoutInrMinor: row.payoutAmountInr,
    payoutStatus: PAYOUT_STATES[row.payoutStatus],
    brief: row.scopeNote?.trim() || null,
    deadlineUtc: row.project.deadlineDate ? row.project.deadlineDate.toISOString() : null,
    supervisor: supervisorFirst ? { firstName: supervisorFirst } : null,
    client: { label: 'Client' },
    requiredTraining: [],
    createdAt: row.createdAt.toISOString(),
    updatedAt: updated.toISOString(),
  };
}
