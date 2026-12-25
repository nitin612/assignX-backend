import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import {
  AttachmentKind,
  Prisma,
  ProjectStatus,
  ProjectUrgency,
  TaskCategory,
  TaskTiming,
  TimelineType,
} from '@prisma/client';
import { isDeepStrictEqual } from 'util';
import { PrismaService } from '../../database/prisma/prisma.service';
import { JwtPayload } from '../auth/decorators/current-user.decorator';
import { ChatLifecycleService } from '../chat/chat-lifecycle.service';
import { DEFAULT_TIME_ZONE, resolveTimeZone, taskDeadline } from '../task-drafts/task-deadline';
import {
  TIMING_BY_FORM_VALUE,
  URGENCY_BY_FORM_VALUE,
  categoryRuleByCategory,
} from '../task-drafts/task-form.catalog';
import { FieldError, checkDraftChange, checkForSubmit } from '../task-drafts/task-form.validator';
import { taskTitle } from '../task-drafts/task-submission.service';
import { ProjectAccessService } from './project-access.service';
import { lockTask } from './project-cancel.service';
import { ProjectDetails, ProjectDetailsService } from './project-details.service';
import { ProjectFilesService } from './project-files.service';
import { logProjectAction } from './project-log';
import { EDITABLE_STATUSES } from './project-status';
import { ProjectStorageService } from './project-storage.service';

export const HAS_QUOTE =
  'This task can no longer be edited because it already has a quote. Please message your coordinator.';
export const TASK_CLOSED = 'This task is closed and can no longer be edited.';
const EDIT_FAILED = 'could not save the changes, please try again';

/** Work spec 3.9: counted in characters, without spaces at the start and end. */
export const TITLE_MIN_LENGTH = 4;
export const TITLE_MAX_LENGTH = 80;

/** Fields that an edit shares with a draft change, checked by the task form's own rules. */
const FORM_FIELDS = [
  'description',
  'answers',
  'extraNotes',
  'timing',
  'customDate',
  'urgency',
] as const;
const EDIT_FIELDS: readonly string[] = [...FORM_FIELDS, 'timeZone', 'title', 'fileIds'];
/** Work spec 7.3 */
const FIXED_FIELDS: readonly string[] = ['category', 'code', 'status', 'agreement'];

const TASK_SELECT = {
  status: true,
  title: true,
  taskCategory: true,
  outcomeDescription: true,
  categoryAnswers: true,
  extraNotes: true,
  timing: true,
  customDate: true,
  clientTimeZone: true,
  urgency: true,
  attachments: {
    where: { kind: AttachmentKind.BRIEF, messageId: null }, // no chat files
    select: { id: true },
  },
} satisfies Prisma.ProjectSelect;
type Task = Prisma.ProjectGetPayload<{ select: typeof TASK_SELECT }>;

type Body = Record<string, unknown>;

interface Edit {
  /** The columns to save. */
  data: Prisma.ProjectUncheckedUpdateInput;
  /** Names of the request fields whose value really changed (work spec 7.10). */
  fields: string[];
  errors: FieldError[];
}

function isPlainObject(value: unknown): value is Body {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** null, "" , only spaces and an empty list all mean "no value". */
function isEmpty(value: unknown): boolean {
  if (typeof value === 'string') return value.trim() === '';
  return value === null || value === undefined || (Array.isArray(value) && value.length === 0);
}

/**
 * Text without spaces around it. A zero character or half an emoji cannot be stored in the
 * database, so those are taken out, as in the cancel reason. Other values are left alone.
 */
function clean(value: unknown): unknown {
  if (Array.isArray(value))
    return value.map((item) => (typeof item === 'string' ? clean(item) : item));
  if (typeof value !== 'string') return value;
  return value
    .replaceAll('\0', '')
    .replace(/\p{Surrogate}/gu, '\ufffd')
    .trim();
}

/**
 * What the edit does to the saved task, and every wrong field. The files are not part of it:
 * they need the database. `now` must be read after the task was locked.
 */
export function planEdit(task: Task, body: Body, now: Date): Edit {
  const errors: FieldError[] = [];
  for (const field of Object.keys(body)) {
    if (FIXED_FIELDS.includes(field)) {
      errors.push({ field, reason: 'cannot be changed after the task is created' });
    } else if (!EDIT_FIELDS.includes(field)) {
      errors.push({ field, reason: 'is not a field that can be edited' });
    }
  }

  // Only what was sent. "" clears a field, which the form's rules know as null.
  const sent: Body = {};
  for (const field of FORM_FIELDS) {
    if (!(field in body)) continue;
    const value = clean(body[field]);
    sent[field] = value === '' ? null : value;
  }
  if (isPlainObject(sent.answers)) {
    sent.answers = Object.fromEntries(
      Object.entries(sent.answers).map(([key, value]) => [key, clean(value)]),
    );
  }

  // A task from the old form has no category; the details show it as "Something Else" too.
  const category = task.taskCategory ?? TaskCategory.SOMETHING_ELSE;
  const wrong = checkDraftChange(category, sent);
  const isWrong = (field: string) => wrong.some((e) => e.field === field);
  /** The new value of a sent field, or the saved one when it was not sent or is wrong. */
  const pick = <T>(field: string, saved: T, read: (value: unknown) => T): T =>
    field in sent && !isWrong(field) ? read(sent[field]) : saved;

  const savedAnswers = isPlainObject(task.categoryAnswers) ? task.categoryAnswers : {};
  const savedTiming = task.timing ?? TaskTiming.NO_FIXED_DEADLINE;
  const next = {
    description: pick('description', task.outcomeDescription, (v) => (v as string) ?? ''),
    answers: pick('answers', savedAnswers, (v) => mergeAnswers(savedAnswers, v)),
    extraNotes: pick('extraNotes', task.extraNotes, (v) => v as string | null),
    timing: pick('timing', savedTiming, (v) =>
      v === null ? TaskTiming.NO_FIXED_DEADLINE : TIMING_BY_FORM_VALUE[v as string],
    ),
    customDate: pick('customDate', task.customDate, (v) =>
      v === null ? null : new Date(`${v as string}T00:00:00Z`),
    ),
    urgency: pick('urgency', task.urgency, (v) =>
      v === null ? ProjectUrgency.STANDARD : URGENCY_BY_FORM_VALUE[v as string],
    ),
  };

  const timingChanged = next.timing !== savedTiming;
  const dateChanged = next.customDate?.getTime() !== task.customDate?.getTime();
  const deadlineChanged = timingChanged || dateChanged;

  // The whole task as it would be saved. The category and the agreement are not the edit's to
  // change, and a saved date may have passed since: neither may block another field.
  const whole = checkForSubmit({ ...next, category, termsAcceptedAt: now }, now).filter(
    (e) => !isWrong(e.field) && (deadlineChanged || e.field !== 'customDate'),
  );
  errors.push(...wrong, ...whole);

  const data: Edit['data'] = {};
  const fields: string[] = [];
  if (next.description !== task.outcomeDescription) {
    data.outcomeDescription = next.description;
    fields.push('description');
  }
  if (!isDeepStrictEqual({ ...next.answers }, { ...savedAnswers })) {
    data.categoryAnswers = next.answers as Prisma.InputJsonObject;
    fields.push('answers');
  }
  if (next.extraNotes !== task.extraNotes) {
    data.extraNotes = next.extraNotes;
    fields.push('extraNotes');
  }
  if (timingChanged) {
    data.timing = next.timing;
    fields.push('timing');
  }
  if (dateChanged) {
    data.customDate = next.customDate;
    fields.push('customDate');
  }
  if (deadlineChanged) {
    // Work spec 7.8. The time zone is saved only here: it is the one the deadline is counted in.
    const savedZone = task.clientTimeZone ?? DEFAULT_TIME_ZONE;
    const timeZone = 'timeZone' in body ? resolveTimeZone(body.timeZone) : savedZone;
    const deadline = taskDeadline(next.timing, next.customDate, timeZone, now);
    data.deadlineAt = deadline?.at ?? null;
    data.deadlineDate = deadline?.date ?? null;
    data.timelineType = deadline ? TimelineType.DEADLINE : TimelineType.FLEXIBLE;
    data.clientTimeZone = timeZone;
    // One zone can have two names (Asia/Kolkata, Asia/Calcutta): that is not a change.
    if (resolveTimeZone(timeZone) !== resolveTimeZone(savedZone)) fields.push('timeZone');
  }
  if (next.urgency !== task.urgency) {
    data.urgency = next.urgency;
    fields.push('urgency');
  }
  if ('title' in body) {
    const title = clean(body.title);
    const length = typeof title === 'string' ? [...title].length : 0;
    if (isEmpty(title)) {
      // As in a create request without a title (work spec 3.9).
      data.title = taskTitle(next.description, categoryRuleByCategory(category)?.label ?? 'New');
    } else if (typeof title !== 'string') {
      errors.push({ field: 'title', reason: 'must be text' });
    } else if (length < TITLE_MIN_LENGTH || length > TITLE_MAX_LENGTH) {
      errors.push({
        field: 'title',
        reason: `must be ${TITLE_MIN_LENGTH} to ${TITLE_MAX_LENGTH} characters`,
      });
    } else {
      data.title = title;
    }
    if (data.title === task.title) delete data.title;
    if (data.title !== undefined) fields.push('title');
  }
  return { data, fields, errors };
}

/** Question by question: an empty value removes that answer; an empty `sent` removes them all. */
function mergeAnswers(saved: Body, sent: unknown): Body {
  if (!isPlainObject(sent)) return {};
  const merged = new Map(Object.entries(saved));
  for (const [key, value] of Object.entries(sent)) {
    if (isEmpty(value)) merged.delete(key);
    else merged.set(key, value);
  }
  return Object.fromEntries(merged);
}

/** The field problems a refused file change carries. Anything else is thrown again. */
function fieldErrorsOf(error: unknown): FieldError[] {
  if (error instanceof BadRequestException) {
    const { errors } = error.getResponse() as { errors?: FieldError[] };
    if (Array.isArray(errors)) return errors;
  }
  throw error;
}

function invalid(errors: FieldError[]): BadRequestException {
  return new BadRequestException({ message: 'Some fields are not valid', errors });
}

/** Edit a task until it has a quote (work spec section 7). */
@Injectable()
export class ProjectEditService {
  private readonly logger = new Logger('Projects');

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProjectAccessService,
    private readonly files: ProjectFilesService,
    private readonly storage: ProjectStorageService,
    private readonly details: ProjectDetailsService,
    private readonly chatLifecycle: ChatLifecycleService,
  ) {}

  async edit(user: JwtPayload, taskId: string, body: unknown): Promise<ProjectDetails> {
    const { id } = await this.access.ownTask(user, taskId);
    if (!isPlainObject(body)) throw invalid([{ field: 'body', reason: 'must be an object' }]);

    let outcome: { changed: boolean; removedKeys: string[] };
    try {
      outcome = await this.prisma.$transaction((tx) => this.editLocked(tx, user, id, body), {
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        maxWait: 10_000,
        timeout: 10_000,
      });
    } catch (error) {
      logProjectAction(this.logger, { projectId: id, action: 'edit', ok: false });
      if (error instanceof HttpException) throw error;
      // Not passed on: a database error can quote the row, and with it the client's words.
      throw new InternalServerErrorException(EDIT_FAILED);
    }

    if (outcome.changed) {
      logProjectAction(this.logger, { projectId: id, action: 'edit', ok: true });
      // Only now: a rolled back edit must still have its files.
      const failed = await this.storage.deleteMany(outcome.removedKeys);
      if (failed.length > 0) {
        logProjectAction(this.logger, { projectId: id, action: 'edit.storage.delete', ok: false });
      }
      await this.chatLifecycle.notifyProjectChanged(id); // never throws
    }
    return this.details.getDetails(user, id);
  }

  private async editLocked(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    id: string,
    body: Body,
  ): Promise<{ changed: boolean; removedKeys: string[] }> {
    await lockTask(tx, id);
    const now = new Date(); // after the wait for the lock
    const task = await tx.project.findUniqueOrThrow({ where: { id }, select: TASK_SELECT });
    if (!EDITABLE_STATUSES.includes(task.status)) {
      const closed: ProjectStatus[] = [ProjectStatus.COMPLETED, ProjectStatus.CANCELLED];
      throw new ConflictException(closed.includes(task.status) ? TASK_CLOSED : HAS_QUOTE);
    }

    const { data, fields, errors } = planEdit(task, body, now);
    let removedKeys: string[] = [];
    if ('fileIds' in body) {
      try {
        const saved = task.attachments.map((file) => file.id);
        const change = await this.changeFiles(tx, user.sub, id, saved, body.fileIds);
        removedKeys = change.removedKeys;
        if (change.changed) fields.push('fileIds');
      } catch (error) {
        errors.push(...fieldErrorsOf(error));
      }
    }
    // Throwing undoes the file changes above (work spec 7.12).
    if (errors.length > 0) throw invalid(errors);
    if (fields.length === 0) return { changed: false, removedKeys: [] };

    await tx.project.update({
      where: { id },
      data: { ...data, updatedAt: now }, // also when only the files changed
      select: { id: true },
    });
    await tx.auditLog.create({
      data: {
        actorId: user.sub,
        role: user.role,
        action: 'PROJECT_EDITED',
        targetType: 'project',
        targetId: id,
        afterJson: { fields }, // names only, never values (work spec 9.3)
      },
    });
    return { changed: true, removedKeys };
  }

  /** Makes the task's files the ones in `sent`, the full list after the edit. */
  private async changeFiles(
    tx: Prisma.TransactionClient,
    clientId: string,
    projectId: string,
    saved: string[],
    sent: unknown,
  ): Promise<{ changed: boolean; removedKeys: string[] }> {
    const list: unknown = isEmpty(sent) ? [] : sent;
    if (!Array.isArray(list) || !list.every((id): id is string => typeof id === 'string')) {
      throw invalid([{ field: 'fileIds', reason: 'must be a list of file ids' }]);
    }
    const wanted = new Set(list.map((id) => id.toLowerCase()));
    const added = [...wanted].filter((id) => !saved.includes(id));
    const removed = saved.filter((id) => !wanted.has(id));
    if (added.length === 0 && removed.length === 0) return { changed: false, removedKeys: [] };

    const removedKeys = await this.files.removeFiles(tx, projectId, removed);
    await this.files.attachUploads(tx, clientId, projectId, added);
    await this.files.checkTaskLimits(tx, projectId);
    return { changed: true, removedKeys };
  }
}
