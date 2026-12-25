import { Injectable, NotFoundException } from '@nestjs/common';
import {
  AttachmentKind,
  CurrencyCode,
  Prisma,
  ProjectStatus,
  ProjectUrgency,
  Role,
  TaskCategory,
  TaskTiming,
} from '@prisma/client';
import { PrismaService } from '../../database/prisma/prisma.service';
import { JwtPayload } from '../auth/decorators/current-user.decorator';
import {
  CategoryRule,
  categoryRuleByCategory,
  formValueForTiming,
} from '../task-drafts/task-form.catalog';
import { ProjectAccessService, TASK_NOT_FOUND } from './project-access.service';
import {
  CANCELLABLE_STATUSES,
  EDITABLE_STATUSES,
  statusLabel,
  toWireStatus,
  WireStatus,
} from './project-status';
import { unreadProjectIds } from './project-unread';

export type AllowedAction = 'edit' | 'cancel';

export interface ProjectDetails {
  id: string;
  code: string;
  title: string;
  status: WireStatus;
  statusLabel: string;
  category: { slug: string; name: string };
  brief: {
    description: string;
    extraNotes: string | null;
    answers: { key: string; label: string; value: unknown }[];
    urgency: ProjectUrgency;
    /** As the form sends it: none, 24h, 2_3_days, 1_week or custom. */
    timing: string;
    /** YYYY-MM-DD */
    customDate: string | null;
    deadlineUtc: string | null;
    clientTimeZone: string | null;
    attachments: {
      id: string;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      createdAt: string;
    }[];
    agreement: {
      acceptedAt: string | null;
      termsVersion: string | null;
      refundPolicyVersion: string | null;
    };
  };
  quote: {
    amountMinor: number;
    currency: CurrencyCode;
    note: string | null;
    expiresAt: string | null;
    expired: boolean;
    version: number;
  } | null;
  payment: null;
  progress: null;
  delivery: null;
  completion: null;
  cancellation: { cancelledAt: string | null; reason: string | null } | null;
  allowedActions: AllowedAction[];
  hasUnread: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * Work spec 6.7: the columns are picked one by one. Never add margin, doer cost, payment
 * provider ids, supervisor or doer data, or a file's address or storage key here.
 */
export const PROJECT_DETAILS_SELECT = {
  id: true,
  projectCode: true,
  clientId: true,
  title: true,
  status: true,
  taskCategory: true,
  outcomeDescription: true,
  extraNotes: true,
  categoryAnswers: true,
  urgency: true,
  timing: true,
  customDate: true,
  deadlineAt: true,
  clientTimeZone: true,
  termsAcceptedAt: true,
  termsVersion: true,
  refundPolicyVersion: true,
  quoteAmountMinor: true,
  quoteCurrency: true,
  quoteNote: true,
  quoteExpiresAt: true,
  quoteVersion: true,
  paidAt: true,
  cancelledAt: true,
  cancelReason: true, // the client's own words
  createdAt: true,
  updatedAt: true,
  attachments: {
    // The client's own brief files. Chat files and work files have other kinds.
    where: { kind: AttachmentKind.BRIEF, messageId: null },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, fileName: true, fileType: true, fileSize: true, createdAt: true },
  },
} satisfies Prisma.ProjectSelect;

type DetailsRow = Prisma.ProjectGetPayload<{ select: typeof PROJECT_DETAILS_SELECT }>;

/** What the reader can do now (work spec 6.5). Only the task's owner can do anything. */
export function allowedActions(
  user: JwtPayload,
  task: Pick<DetailsRow, 'clientId' | 'status' | 'paidAt'>,
): AllowedAction[] {
  const canOwn = user.role === Role.CLIENT || user.role === Role.FOUNDER;
  if (!canOwn || task.clientId !== user.sub) return [];
  const actions: AllowedAction[] = [];
  if (EDITABLE_STATUSES.includes(task.status)) actions.push('edit');
  if (CANCELLABLE_STATUSES.includes(task.status) && !task.paidAt) actions.push('cancel');
  return actions;
}

/** The saved answers in the order of the form, each with its question's name. */
function briefAnswers(
  answers: Prisma.JsonValue,
  rule: CategoryRule | undefined,
): ProjectDetails['brief']['answers'] {
  if (typeof answers !== 'object' || answers === null || Array.isArray(answers)) return [];
  const saved = Object.keys(answers);
  const asked = rule?.questions.filter((q) => saved.includes(q.key)) ?? [];
  // A question that left the form since: the answer still shows, with the key as its name.
  const rest = saved.filter((key) => !asked.some((q) => q.key === key));
  return [...asked, ...rest.map((key) => ({ key, label: key }))].map(({ key, label }) => ({
    key,
    label,
    value: answers[key],
  }));
}

const iso = (value: Date | null): string | null => value?.toISOString() ?? null;

export function toProjectDetails(
  task: DetailsRow,
  view: { user: JwtPayload; hasUnread: boolean; now: Date },
): ProjectDetails {
  const rule = categoryRuleByCategory(task.taskCategory ?? TaskCategory.SOMETHING_ELSE);
  return {
    id: task.id,
    code: task.projectCode,
    title: task.title,
    status: toWireStatus(task.status),
    statusLabel: statusLabel(task.status),
    category: { slug: rule?.slug ?? 'other', name: rule?.label ?? 'Something Else' },
    brief: {
      description: task.outcomeDescription,
      extraNotes: task.extraNotes,
      answers: briefAnswers(task.categoryAnswers, rule),
      urgency: task.urgency,
      timing: formValueForTiming(task.timing ?? TaskTiming.NO_FIXED_DEADLINE),
      customDate: iso(task.customDate)?.slice(0, 10) ?? null,
      deadlineUtc: iso(task.deadlineAt),
      clientTimeZone: task.clientTimeZone,
      attachments: task.attachments.map((file) => ({
        id: file.id,
        fileName: file.fileName,
        mimeType: file.fileType,
        sizeBytes: file.fileSize,
        createdAt: file.createdAt.toISOString(),
      })),
      agreement: {
        acceptedAt: iso(task.termsAcceptedAt),
        termsVersion: task.termsVersion,
        refundPolicyVersion: task.refundPolicyVersion,
      },
    },
    quote:
      task.quoteAmountMinor === null || task.quoteCurrency === null
        ? null
        : {
            amountMinor: task.quoteAmountMinor,
            currency: task.quoteCurrency,
            note: task.quoteNote,
            expiresAt: iso(task.quoteExpiresAt),
            expired: task.quoteExpiresAt !== null && task.quoteExpiresAt <= view.now,
            version: task.quoteVersion,
          },
    // Empty until those features exist (work spec 6.6).
    payment: null,
    progress: null,
    delivery: null,
    completion: null,
    cancellation:
      task.status === ProjectStatus.CANCELLED
        ? { cancelledAt: iso(task.cancelledAt), reason: task.cancelReason }
        : null,
    allowedActions: allowedActions(view.user, task),
    hasUnread: view.hasUnread,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
  };
}

@Injectable()
export class ProjectDetailsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProjectAccessService,
  ) {}

  /**
   * The full details of one task (work spec section 6). It checks access itself, so no caller
   * can show a task to someone who may not open it. `projectId` may also be the task's code.
   */
  async getDetails(user: JwtPayload, projectId: string): Promise<ProjectDetails> {
    const { id } = await this.access.openTask(user, projectId);
    const [task, unread] = await Promise.all([
      this.prisma.project.findUnique({ where: { id }, select: PROJECT_DETAILS_SELECT }),
      unreadProjectIds(this.prisma, user.sub, [id]),
    ]);
    if (!task) throw new NotFoundException(TASK_NOT_FOUND);
    return toProjectDetails(task, { user, hasUnread: unread.has(id), now: new Date() });
  }
}
