import {
  DoerPayoutStatus,
  ProjectDoerStatus as Part,
  ProjectStatus as P,
  WorkCategory,
} from '@prisma/client';
import {
  WORK_ITEM_SELECT,
  WorkItemRow,
  doerStatusOf,
  projectStatusOf,
  toWorkItem,
} from './doer-work.mapper';

const row = (over: Partial<WorkItemRow> = {}, project: Partial<WorkItemRow['project']> = {}) =>
  ({
    id: 'pd-1',
    projectId: 'p-1',
    discipline: 'Design',
    payoutAmountInr: 1_800_000,
    scopeNote: '  Three logo concepts  ',
    workingLink: 'https://docs.example/doc',
    status: Part.ACCEPTED,
    payoutStatus: DoerPayoutStatus.RELEASED,
    createdAt: new Date('2026-12-01T10:00:00Z'),
    updatedAt: new Date('2026-12-02T10:00:00Z'),
    ...over,
    project: {
      projectCode: 'AX-000123',
      category: WorkCategory.GRAPHIC_DESIGN,
      status: P.IN_PROGRESS,
      deadlineDate: new Date('2026-12-20T00:00:00Z'),
      updatedAt: new Date('2026-12-03T10:00:00Z'),
      supervisor: { name: 'Priya  Sharma' },
      ...project,
    },
  }) as WorkItemRow;

describe('doer work mapper', () => {
  it.each([
    [Part.REMOVED, P.IN_PROGRESS, 'removed', 'cancelled'],
    [Part.ACCEPTED, P.CANCELLED, 'cancelled', 'cancelled'],
    [Part.COMPLETED, P.IN_REVIEW, 'approved', 'in_review'],
    [Part.ACCEPTED, P.COMPLETED, 'approved', 'completed'],
    [Part.ACCEPTED, P.DELIVERED, 'awaiting_client', 'delivered'],
    [Part.ACCEPTED, P.IN_REVIEW, 'submitted', 'in_review'],
    [Part.ACCEPTED, P.REVISION_REQUESTED, 'changes_requested', 'in_progress'],
    [Part.ACCEPTED, P.IN_PROGRESS, 'not_started', 'in_progress'],
  ])('%s part on a %s project is %s / %s', (part, project, doerStatus, projectStatus) => {
    expect(doerStatusOf(part, project)).toBe(doerStatus);
    expect(projectStatusOf(part, project)).toBe(projectStatus);
  });

  it('maps a row to the doer-facing item', () => {
    expect(toWorkItem(row())).toEqual({
      id: 'pd-1',
      projectId: 'p-1',
      projectCode: 'AX-000123',
      category: 'GRAPHIC_DESIGN',
      discipline: 'Design',
      doerStatus: 'not_started',
      projectStatus: 'in_progress',
      started: false,
      startedAt: null,
      workingLink: 'https://docs.example/doc',
      workingLinkReady: true,
      stageNote: null,
      progressPercent: null,
      qcBounceCount: 0,
      lastBounceReason: null,
      revisionCount: 0,
      revisionReason: null,
      payoutInrMinor: 1_800_000,
      payoutStatus: 'queued',
      brief: 'Three logo concepts',
      deadlineUtc: '2026-12-20T00:00:00.000Z',
      supervisor: { firstName: 'Priya' },
      client: { label: 'Client' },
      requiredTraining: [],
      createdAt: '2026-12-01T10:00:00.000Z',
      // The later of the part's and the project's update time.
      updatedAt: '2026-12-03T10:00:00.000Z',
    });
  });

  it('treats a blank link, scope note and supervisor as missing', () => {
    const item = toWorkItem(
      row({ workingLink: '   ', scopeNote: null }, { supervisor: null, deadlineDate: null }),
    );
    expect(item.workingLink).toBeNull();
    expect(item.workingLinkReady).toBe(false);
    expect(item.brief).toBeNull();
    expect(item.supervisor).toBeNull();
    expect(item.deadlineUtc).toBeNull();
  });

  it('never selects client-written or client-identifying project fields (BR-001)', () => {
    const projectFields = Object.keys(WORK_ITEM_SELECT.project.select);
    expect(projectFields.sort()).toEqual(
      ['category', 'deadlineDate', 'projectCode', 'status', 'supervisor', 'updatedAt'].sort(),
    );
    for (const field of ['doerId', 'tdsAmountInr', 'netPayoutInr', 'liabilityDecision']) {
      expect(Object.keys(WORK_ITEM_SELECT)).not.toContain(field);
    }
  });
});
