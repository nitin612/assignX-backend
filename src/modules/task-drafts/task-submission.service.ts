import {
  BadRequestException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  AttachmentKind,
  MessageSenderRole,
  Prisma,
  ProjectStatus,
  Role,
  TaskCategory,
  TaskDraft,
  TimelineType,
  WorkCategory,
} from '@prisma/client';
import { createHmac, randomBytes, randomUUID } from 'crypto';
import type { Response } from 'express';
import type { Readable } from 'stream';
import { PrismaService } from '../../database/prisma/prisma.service';
import { JwtPayload } from '../auth/decorators/current-user.decorator';
import { ChatLifecycleService } from '../chat/chat-lifecycle.service';
import { DraftRequestContext } from './draft-context.decorator';
import { DraftIdentityService } from './draft-identity.service';
import { logDraftAction } from './draft-log';
import { DraftStorageService } from './draft-storage.service';
import { resolveTimeZone, taskDeadline } from './task-deadline';
import {
  categoryRuleByCategory,
  formValueForTiming,
  formValueForUrgency,
} from './task-form.catalog';
import { checkForSubmit } from './task-form.validator';

export const DRAFT_NOT_FOUND = 'draft not found';
export const FILE_NOT_FOUND = 'file not found';
export const TASK_NOT_FOUND = 'task not found';
export const SUBMIT_FAILED = 'could not submit the task, please try again';
/** Spec 7.16: a repeat of a submit that already worked returns the same task. */
export const REPEAT_WINDOW_MS = 10 * 60 * 1000;
export const TASK_FILE_LINK_SECONDS = 15 * 60;

const TOKEN_PURPOSE = 'task-file';
const DRAFT_FILE_PREFIX = 'task-drafts/';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Same rule as GET /work/requests/:id: the owner, or these staff roles. */
const STAFF_ROLES: readonly string[] = [Role.ADMIN, Role.SUPERVISOR, Role.FOUNDER, Role.SUPPORT];

/** The old WorkCategory column is still required, so old screens keep working (ticket AD-7). */
export const WORK_CATEGORY_FOR: Record<TaskCategory, WorkCategory> = {
  [TaskCategory.WRITING_CONTENT]: WorkCategory.CONTENT_WRITING,
  [TaskCategory.DESIGN]: WorkCategory.GRAPHIC_DESIGN,
  [TaskCategory.CREATIVE_MEDIA]: WorkCategory.VIDEO_EDITING,
  [TaskCategory.IT_SOFTWARE]: WorkCategory.WEBSITE_DEVELOPMENT,
  [TaskCategory.AI_AUTOMATION]: WorkCategory.AI_AUTOMATION,
  [TaskCategory.MARKETING]: WorkCategory.DIGITAL_MARKETING,
  [TaskCategory.RESEARCH_BUSINESS]: WorkCategory.OTHER,
  [TaskCategory.SOMETHING_ELSE]: WorkCategory.OTHER,
};

export interface TaskFileResponse {
  id: string;
  name: string;
  type: string;
  sizeBytes: number;
}

export interface TaskResponse {
  id: string;
  projectCode: string;
  title: string;
  status: ProjectStatus;
  category: string | null;
  description: string;
  answers: Record<string, unknown>;
  extraNotes: string | null;
  files: TaskFileResponse[];
  timing: string;
  customDate: string | null;
  deadline: string | null;
  deadlineAt: string | null;
  clientTimeZone: string | null;
  urgency: string;
  agreement: {
    acceptedAt: string | null;
    termsVersion: string | null;
    refundPolicyVersion: string | null;
  };
  createdAt: string;
}

export interface SubmitResult {
  created: boolean;
  task: TaskResponse;
}

export interface TaskFileDownload {
  name: string;
  type: string;
  sizeBytes: number;
  stream: Readable;
}

/**
 * Spec 7.8: the first sentence of the description if it has 4 to 80 characters; a longer
 * one is cut to 77 characters plus "..."; a shorter one gives "<Category> task".
 */
export function taskTitle(description: string, categoryLabel: string): string {
  const text = description.replace(/\s+/g, ' ').trim();
  const end = text.search(/[.!?](\s|$)/);
  const sentence = (end === -1 ? text : text.slice(0, end + 1)).trim();
  const chars = Array.from(sentence);
  if (chars.length < 4) return `${categoryLabel} task`;
  if (chars.length <= 80) return sentence;
  return `${chars.slice(0, 77).join('').trimEnd()}...`;
}

function dateOnly(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

const TASK_SELECT = {
  id: true,
  projectCode: true,
  title: true,
  status: true,
  taskCategory: true,
  outcomeDescription: true,
  categoryAnswers: true,
  extraNotes: true,
  timing: true,
  customDate: true,
  deadlineDate: true,
  deadlineAt: true,
  clientTimeZone: true,
  urgency: true,
  termsAcceptedAt: true,
  termsVersion: true,
  refundPolicyVersion: true,
  createdAt: true,
  attachments: {
    where: { kind: AttachmentKind.BRIEF, storageKey: { startsWith: DRAFT_FILE_PREFIX } },
    orderBy: { createdAt: 'asc' },
    select: { id: true, fileName: true, fileType: true, fileSize: true },
  },
} satisfies Prisma.ProjectSelect;

type TaskRow = Prisma.ProjectGetPayload<{ select: typeof TASK_SELECT }>;

/** Spec 7.12: only the task's own fields; no supervisor, cost, margin or quote. */
export function toTaskResponse(task: TaskRow): TaskResponse {
  const answers = task.categoryAnswers;
  return {
    id: task.id,
    projectCode: task.projectCode,
    title: task.title,
    status: task.status,
    category: task.taskCategory ? (categoryRuleByCategory(task.taskCategory)?.slug ?? null) : null,
    description: task.outcomeDescription,
    answers:
      typeof answers === 'object' && answers !== null && !Array.isArray(answers)
        ? (answers as Record<string, unknown>)
        : {},
    extraNotes: task.extraNotes,
    files: task.attachments.map((a) => ({
      id: a.id,
      name: a.fileName,
      type: a.fileType,
      sizeBytes: a.fileSize,
    })),
    timing: task.timing ? formValueForTiming(task.timing) : 'none',
    customDate: dateOnly(task.customDate),
    deadline: dateOnly(task.deadlineDate),
    deadlineAt: task.deadlineAt?.toISOString() ?? null,
    clientTimeZone: task.clientTimeZone,
    urgency: formValueForUrgency(task.urgency),
    agreement: {
      acceptedAt: task.termsAcceptedAt?.toISOString() ?? null,
      termsVersion: task.termsVersion,
      refundPolicyVersion: task.refundPolicyVersion,
    },
    createdAt: task.createdAt.toISOString(),
  };
}

/**
 * Turns the signed-in client's draft into one task (spec section 7), and gives out short
 * links to the task's files (7.13).
 */
@Injectable()
export class TaskSubmissionService {
  private readonly logger = new Logger('TaskDrafts');
  private readonly tokenSecret: string;
  private readonly apiPrefix: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly identity: DraftIdentityService,
    private readonly storage: DraftStorageService,
    private readonly chatLifecycle: ChatLifecycleService,
    private readonly jwt: JwtService,
    config: ConfigService,
  ) {
    // Its own key: a task file link is never a sign-in token or a draft file link.
    this.tokenSecret = createHmac('sha256', config.getOrThrow<string>('JWT_SECRET'))
      .update('task-file-download')
      .digest('base64');
    this.apiPrefix = config.get<string>('api.prefix', 'api/v1');
  }

  /**
   * Spec 7.4 to 7.17. `ctx.user` is always set: the controller requires sign-in (1.3).
   * `timeZone` is what the browser reports (7.21); a missing or wrong one means India (7.22).
   */
  async submit(
    ctx: DraftRequestContext,
    res: Response,
    timeZone?: unknown,
    now: Date = new Date(),
  ): Promise<SubmitResult> {
    const user = ctx.user as JwtPayload;
    const zone = resolveTimeZone(timeZone);
    const current = await this.identity.findCurrent(ctx);
    if (!current) return this.repeatOrNotFound(user.sub, now);

    let outcome: { created: boolean; taskId: string };
    try {
      outcome = await this.prisma.$transaction(
        async (tx) => {
          // Spec 7.16: one submit at a time per draft; a second one finds the task.
          const locked = await tx.$queryRaw<
            { submitted_project_id: string | null; client_id: string | null }[]
          >`
            SELECT submitted_project_id, client_id FROM task_drafts WHERE id = ${current.id}::uuid FOR UPDATE`;
          if (locked.length === 0 || locked[0].client_id !== user.sub) {
            throw new NotFoundException(DRAFT_NOT_FOUND);
          }
          if (locked[0].submitted_project_id) {
            return { created: false, taskId: locked[0].submitted_project_id };
          }

          const draft = await tx.taskDraft.findUniqueOrThrow({
            where: { id: current.id },
            include: { files: { orderBy: { createdAt: 'asc' } } },
          });
          // Spec 7.5 and 7.15: every rule of sections 4 and 5; nothing changes on an error.
          const errors = checkForSubmit(draft, now);
          if (errors.length > 0) {
            throw new BadRequestException({ message: 'Some fields are not valid', errors });
          }

          const taskId = await this.createTask(tx, draft, user.sub, zone, now);
          if (draft.files.length > 0) {
            await tx.projectAttachment.createMany({
              data: draft.files.map((file) => {
                const id = randomUUID();
                return {
                  id,
                  projectId: taskId,
                  fileName: file.fileName,
                  fileUrl: `/${this.apiPrefix}/tasks/${taskId}/files/${id}/link`,
                  fileType: file.fileType,
                  fileSize: file.sizeBytes,
                  uploadedBy: user.sub,
                  uploadedByRole: MessageSenderRole.CLIENT,
                  kind: AttachmentKind.BRIEF,
                  storageKey: file.storageKey, // the bytes stay where they are
                  draftFileId: file.id,
                  createdAt: file.createdAt,
                };
              }),
            });
          }
          // Spec 7.14: the draft is finished, and its browser key no longer opens it.
          await tx.taskDraft.update({
            where: { id: draft.id },
            data: { submittedAt: now, submittedProjectId: taskId, keyHash: null },
          });
          return { created: true, taskId };
        },
        { timeout: 30_000 },
      );
    } catch (error) {
      logDraftAction(this.logger, { draftId: current.id, action: 'submit', ok: false });
      if (error instanceof HttpException) throw error;
      // Spec 7.17: nothing was saved; the draft and the account stay, so submit can be tried again.
      throw new InternalServerErrorException(SUBMIT_FAILED);
    }

    if (ctx.key) this.identity.clearKey(res);
    if (outcome.created) {
      logDraftAction(this.logger, { draftId: current.id, action: 'submit', ok: true });
      await this.afterSubmit(outcome.taskId, user.sub);
    }
    return { created: outcome.created, task: await this.loadTask(outcome.taskId) };
  }

  /** Spec 7.13: a 15-minute link to one of the task's files, for people who can open the task. */
  async createFileLink(
    user: JwtPayload,
    taskId: string,
    fileId: string,
  ): Promise<{ url: string; expiresAt: string }> {
    if (!UUID.test(taskId)) throw new NotFoundException(TASK_NOT_FOUND);
    const [task, account] = await Promise.all([
      this.prisma.project.findUnique({ where: { id: taskId }, select: { clientId: true } }),
      // The role is read from the account, as GET /work/requests/:id does, not from the token.
      this.prisma.user.findUnique({ where: { id: user.sub }, select: { role: true } }),
    ]);
    // Not the owner and not staff: the same 404 as a task that doesn't exist.
    if (!task || !account || (task.clientId !== user.sub && !STAFF_ROLES.includes(account.role))) {
      throw new NotFoundException(TASK_NOT_FOUND);
    }
    if (!UUID.test(fileId)) throw new NotFoundException(FILE_NOT_FOUND);
    const file = await this.prisma.projectAttachment.findFirst({
      where: {
        id: fileId,
        projectId: taskId,
        kind: AttachmentKind.BRIEF,
        storageKey: { startsWith: DRAFT_FILE_PREFIX },
      },
      select: { id: true },
    });
    if (!file) throw new NotFoundException(FILE_NOT_FOUND);

    const token = await this.jwt.signAsync(
      { purpose: TOKEN_PURPOSE, fileId: file.id },
      { secret: this.tokenSecret, expiresIn: TASK_FILE_LINK_SECONDS },
    );
    const { exp } = this.jwt.decode<{ exp: number }>(token);
    return {
      url: `/${this.apiPrefix}/tasks/files/download?token=${encodeURIComponent(token)}`,
      expiresAt: new Date(exp * 1000).toISOString(),
    };
  }

  /** Spec 7.13 with 6.6: the token is checked, then the file is looked up again. */
  async openFileByToken(token: unknown): Promise<TaskFileDownload> {
    let fileId: string | null = null;
    if (typeof token === 'string' && token.length > 0 && token.length < 2000) {
      try {
        const payload = await this.jwt.verifyAsync<{ purpose?: string; fileId?: string }>(token, {
          secret: this.tokenSecret,
        });
        if (payload.purpose === TOKEN_PURPOSE && typeof payload.fileId === 'string')
          fileId = payload.fileId;
      } catch {
        fileId = null;
      }
    }
    if (!fileId || !UUID.test(fileId)) throw new NotFoundException(FILE_NOT_FOUND);
    const file = await this.prisma.projectAttachment.findFirst({
      where: {
        id: fileId,
        kind: AttachmentKind.BRIEF,
        storageKey: { startsWith: DRAFT_FILE_PREFIX },
      },
    });
    if (!file?.storageKey) throw new NotFoundException(FILE_NOT_FOUND);
    const stream = await this.storage.open(file.storageKey);
    if (!stream) throw new NotFoundException(FILE_NOT_FOUND);
    return { name: file.fileName, type: file.fileType, sizeBytes: file.fileSize, stream };
  }

  /** Spec 7.6 to 7.10. No supervisor, budget, phases or milestones are made up. */
  private async createTask(
    tx: Prisma.TransactionClient,
    draft: TaskDraft,
    clientId: string,
    timeZone: string,
    now: Date,
  ): Promise<string> {
    const category = draft.category as TaskCategory; // checked by checkForSubmit
    const description = (draft.description ?? '').trim();
    const deadline = taskDeadline(draft.timing, draft.customDate, timeZone, now);
    const project = await tx.project.create({
      data: {
        projectCode: await this.newProjectCode(tx),
        clientId,
        title: taskTitle(description, categoryRuleByCategory(category)?.label ?? 'New'),
        category: WORK_CATEGORY_FOR[category],
        taskCategory: category,
        outcomeDescription: description,
        categoryAnswers: (draft.answers ?? {}) as Prisma.InputJsonValue,
        extraNotes: draft.extraNotes,
        timing: draft.timing,
        customDate: draft.customDate,
        timelineType: deadline ? TimelineType.DEADLINE : TimelineType.FLEXIBLE,
        deadlineDate: deadline?.date ?? null,
        deadlineAt: deadline?.at ?? null,
        clientTimeZone: timeZone,
        urgency: draft.urgency,
        termsAcceptedAt: draft.termsAcceptedAt,
        termsVersion: draft.termsVersion,
        refundPolicyVersion: draft.refundPolicyVersion,
        status: ProjectStatus.AWAITING_QUOTE,
        progress: 0,
        supervisorId: null,
        budgetType: null,
        estimatedBudget: null,
        currentPhase: null,
        currentMilestone: null,
      },
      select: { id: true },
    });
    return project.id;
  }

  /** Same shape as /work: AX- and 6 hex characters. */
  private async newProjectCode(tx: Prisma.TransactionClient): Promise<string> {
    for (let i = 0; i < 10; i++) {
      const code = `AX-${randomBytes(3).toString('hex').toUpperCase()}`;
      const taken = await tx.project.findUnique({
        where: { projectCode: code },
        select: { id: true },
      });
      if (!taken) return code;
    }
    return `AX-${randomBytes(5).toString('hex').toUpperCase()}`;
  }

  /** Spec 7.11 and 7.20: done after the task is saved; a failure never undoes the task. */
  private async afterSubmit(taskId: string, clientId: string): Promise<void> {
    try {
      const task = await this.prisma.project.findUniqueOrThrow({
        where: { id: taskId },
        select: { title: true, projectCode: true },
      });
      await this.prisma.notification.create({
        data: {
          userId: clientId,
          category: 'work',
          title: 'Work Request Received',
          message: `Your work request "${task.title}" (${task.projectCode}) has been submitted for review.`,
          projectId: taskId,
          projectTitle: task.title,
          actionRoute: `/work/${taskId}`,
          isRead: false,
        },
      });
    } catch {
      logDraftAction(this.logger, { draftId: null, action: 'submit.notification', ok: false });
    }
    try {
      await this.chatLifecycle.onProjectEvent(taskId, 'task_submitted', {
        eventId: `task_submitted:${taskId}`,
      });
    } catch {
      logDraftAction(this.logger, { draftId: null, action: 'submit.chat', ok: false });
    }
  }

  /** Spec 7.16: a repeat that arrives after the first submit finished gets the same task. */
  private async repeatOrNotFound(clientId: string, now: Date): Promise<SubmitResult> {
    const recent = await this.prisma.taskDraft.findFirst({
      where: {
        clientId,
        submittedProjectId: { not: null },
        submittedAt: { gte: new Date(now.getTime() - REPEAT_WINDOW_MS) },
      },
      orderBy: { submittedAt: 'desc' },
      select: { submittedProjectId: true },
    });
    if (!recent?.submittedProjectId) throw new NotFoundException(DRAFT_NOT_FOUND);
    return { created: false, task: await this.loadTask(recent.submittedProjectId) };
  }

  private async loadTask(taskId: string): Promise<TaskResponse> {
    const task = await this.prisma.project.findUniqueOrThrow({
      where: { id: taskId },
      select: TASK_SELECT,
    });
    return toTaskResponse(task);
  }
}
