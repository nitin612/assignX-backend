import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { Prisma, ProjectStatus, ProjectUrgency, TaskTiming, TimelineType } from '@prisma/client';
import { PrismaService } from '../../database/prisma/prisma.service';
import { JwtPayload } from '../auth/decorators/current-user.decorator';
import { ChatLifecycleService } from '../chat/chat-lifecycle.service';
import { resolveTimeZone, taskDeadline } from '../task-drafts/task-deadline';
import {
  CategoryRule,
  TIMING_BY_FORM_VALUE,
  URGENCY_BY_FORM_VALUE,
  categoryRuleBySlug,
} from '../task-drafts/task-form.catalog';
import {
  DraftValues,
  FieldError,
  checkDraftChange,
  checkForSubmit,
} from '../task-drafts/task-form.validator';
import {
  WORK_CATEGORY_FOR,
  newProjectCode,
  taskTitle,
} from '../task-drafts/task-submission.service';
import { ProjectDetails, ProjectDetailsService } from './project-details.service';
import {
  FILE_NOT_USABLE,
  MAX_FILES_PER_TASK,
  MAX_TASK_BYTES,
  ProjectFilesService,
  TASK_FILES_TOO_LARGE,
  TOO_MANY_REQUESTS,
  TOO_MANY_TASK_FILES,
} from './project-files.service';
import { logProjectAction } from './project-log';

export const REQUEST_KEY_HEADER = 'Idempotency-Key';
export const NOT_AGREED = 'Please agree to the Terms of Service and Refund Policy';
export const CREATE_FAILED = 'could not create the task, please try again';
/** Work spec 3.18 */
export const MAX_TASKS_PER_HOUR = 20;
const NOT_VALID = 'Some fields are not valid';
const REQUEST_KEY_MAX_LENGTH = 200;
const TITLE_MIN_LENGTH = 4;
const TITLE_MAX_LENGTH = 80;
const HOUR_MS = 60 * 60 * 1000;
/** Work spec 3.13 */
const REQUEST_KEY_MS = 24 * HOUR_MS;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** One client's requests wait for each other, so allow more than Prisma's 2 and 5 seconds. */
const CREATE_TX = {
  isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
  maxWait: 20_000,
  timeout: 20_000,
};

export interface CreateResult {
  /** False when the request key was used before: `task` is then the first task. */
  created: boolean;
  task: ProjectDetails;
}

/** A checked form, ready to save. */
interface TaskForm {
  rule: CategoryRule;
  description: string;
  answers: Record<string, unknown>;
  extraNotes: string | null;
  timing: TaskTiming;
  customDate: Date | null;
  urgency: ProjectUrgency;
  termsVersion: string | null;
  refundPolicyVersion: string | null;
  title: string;
  timeZone: string;
  fileIds: string[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * The same value with only text the database can hold: no zero characters, no half emoji.
 * Goes as deep as the form does (a list inside the answers).
 */
function storable(value: unknown, depth = 3): unknown {
  if (typeof value === 'string') {
    return value.replaceAll('\0', '').replace(/\p{Surrogate}/gu, '\ufffd');
  }
  if (depth === 0 || typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) return value.map((item) => storable(item, depth - 1));
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, storable(item, depth - 1)]),
  );
}

/** Trimmed text, or null when there is none. */
function cleanText(value: unknown): string | null {
  return typeof value === 'string' ? value.trim() || null : null;
}

/** The answers as a draft stores them: trimmed, without the empty ones. */
function cleanAnswers(answers: unknown): Record<string, unknown> {
  if (!isPlainObject(answers)) return {};
  return Object.fromEntries(
    Object.entries(answers)
      .map(([key, value]): [string, unknown] => {
        if (typeof value === 'string') return [key, value.trim()];
        return [key, Array.isArray(value) ? value.map((v) => cleanText(v) ?? v) : value];
      })
      .filter(([, value]) => {
        if (value === null || value === undefined || value === '') return false;
        return !(Array.isArray(value) && value.length === 0);
      }),
  );
}

/** Fields where an edit also takes "" for "no value" and spaces around it (work spec 7.5). */
const TRIMMED_FIELDS = ['timing', 'customDate', 'urgency', 'fileIds'] as const;

function trimmedFields(body: Record<string, unknown>): Record<string, unknown> {
  const result = { ...body };
  for (const field of TRIMMED_FIELDS) {
    if (typeof result[field] === 'string') result[field] = cleanText(result[field]);
  }
  return result;
}

function titleError(title: unknown): FieldError | null {
  if (title === null || title === undefined) return null;
  if (typeof title !== 'string') return { field: 'title', reason: 'must be text' };
  const length = Array.from(title.trim()).length; // an emoji is one character
  return length === 0 || (length >= TITLE_MIN_LENGTH && length <= TITLE_MAX_LENGTH)
    ? null
    : {
        field: 'title',
        reason: `must be ${TITLE_MIN_LENGTH} to ${TITLE_MAX_LENGTH} characters`,
      };
}

/**
 * Checks the form with the rules of the drafts (work spec 3.1 to 3.9) and names every wrong
 * field once. `form` may be used only when there are no errors. Files are checked later.
 */
function readForm(sent: unknown, now: Date): { form: TaskForm; errors: FieldError[] } {
  const body = storable(sent);
  const isObject = isPlainObject(body);
  const { title, timeZone, fileIds, ...fields } = isObject ? trimmedFields(body) : {};

  const rule =
    typeof fields.category === 'string' ? categoryRuleBySlug(fields.category) : undefined;
  const agreement = isPlainObject(fields.agreement) ? fields.agreement : {};
  const customDate = typeof fields.customDate === 'string' ? fields.customDate : null;
  const values = {
    category: rule?.category ?? null,
    description: cleanText(fields.description),
    answers: fields.answers,
    extraNotes: cleanText(fields.extraNotes),
    timing:
      TIMING_BY_FORM_VALUE[cleanText(fields.timing) ?? 'none'] ?? TaskTiming.NO_FIXED_DEADLINE,
    customDate,
    urgency:
      URGENCY_BY_FORM_VALUE[cleanText(fields.urgency) ?? 'standard'] ?? ProjectUrgency.STANDARD,
    termsAcceptedAt: agreement.accepted === true ? now : null,
  } satisfies DraftValues;

  let errors: FieldError[];
  if (!isObject) {
    errors = [{ field: 'body', reason: 'must be an object' }];
  } else {
    errors = checkDraftChange(null, fields);
    // `step` belongs to a draft, not to a task.
    if ('step' in fields) {
      errors.push({ field: 'step', reason: 'is not a field of the task form' });
    }
    // Where both checks refuse a field, the first says best what is wrong with it.
    const named = new Set(errors.map((e) => e.field));
    errors.push(
      ...checkForSubmit(values, now)
        .filter((e) => !named.has(e.field))
        .map((e) => (e.field === 'agreement' ? { ...e, reason: NOT_AGREED } : e)),
    );
    const wrongTitle = titleError(title);
    if (wrongTitle) errors.push(wrongTitle);
  }

  const description = values.description ?? '';
  return {
    errors,
    form: {
      ...values,
      rule: rule!, // without one there is an error
      description,
      answers: cleanAnswers(fields.answers),
      customDate: customDate ? new Date(`${customDate}T00:00:00Z`) : null,
      termsVersion: cleanText(agreement.termsVersion),
      refundPolicyVersion: cleanText(agreement.refundPolicyVersion),
      title: cleanText(title) ?? taskTitle(description, rule?.label ?? 'New'),
      timeZone: resolveTimeZone(timeZone),
      fileIds: (fileIds ?? []) as string[], // attachUploads refuses anything but a list of ids
    },
  };
}

/** Work spec 3.6: when only the agreement is missing, the answer says just that. */
function refused(errors: FieldError[]): BadRequestException {
  const onlyAgreement =
    errors.some((e) => e.reason === NOT_AGREED) &&
    errors.every((e) => e.field === 'agreement' || e.field === 'agreement.accepted');
  return new BadRequestException({ message: onlyAgreement ? NOT_AGREED : NOT_VALID, errors });
}

/** Create a task (work spec section 3). */
@Injectable()
export class ProjectCreateService {
  private readonly logger = new Logger('Projects');

  constructor(
    private readonly prisma: PrismaService,
    private readonly files: ProjectFilesService,
    private readonly details: ProjectDetailsService,
    private readonly chatLifecycle: ChatLifecycleService,
  ) {}

  async create(user: JwtPayload, body: unknown, requestKey?: string): Promise<CreateResult> {
    const keyIsValid =
      requestKey === undefined ||
      (requestKey.length >= 1 && requestKey.length <= REQUEST_KEY_MAX_LENGTH);
    const key = keyIsValid ? requestKey : undefined;

    // Work spec 3.13: a repeat gets the first task, whatever the body is this time.
    const known = await this.findByKey(this.prisma, user.sub, key, new Date());
    if (known) return { created: false, task: await this.details.getDetails(user, known) };

    const { form, errors } = readForm(body, new Date());
    if (!keyIsValid) {
      const reason = `must be 1 to ${REQUEST_KEY_MAX_LENGTH} characters`;
      errors.push({ field: REQUEST_KEY_HEADER, reason });
    }
    if (errors.length > 0) {
      const reason = await this.fileProblem(user.sub, form.fileIds);
      throw refused(reason ? [...errors, { field: 'fileIds', reason }] : errors);
    }

    let outcome: { created: boolean; id: string };
    try {
      outcome = await this.prisma.$transaction(
        (tx) => this.createLocked(tx, user.sub, form, key),
        CREATE_TX,
      );
    } catch (error) {
      logProjectAction(this.logger, { projectId: null, action: 'create', ok: false });
      if (error instanceof HttpException) throw error;
      // Not passed on: a database error can quote the row, and with it the form.
      throw new InternalServerErrorException(CREATE_FAILED);
    }

    const { created, id } = outcome;
    if (created) {
      logProjectAction(this.logger, { projectId: id, action: 'create', ok: true });
      await this.afterCreate(id, user.sub);
    }
    return { created, task: await this.details.getDetails(user, id) };
  }

  /** Everything here is saved together or not at all (work spec 3.12). */
  private async createLocked(
    tx: Prisma.TransactionClient,
    clientId: string,
    form: TaskForm,
    key: string | undefined,
  ): Promise<{ created: boolean; id: string }> {
    // One create at a time for each client, for the request key and the hourly limit.
    const lock = `task-create:${clientId}`;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))::text`;
    const now = new Date(); // after the wait for the lock

    const known = await this.findByKey(tx, clientId, key, now);
    if (known) return { created: false, id: known };
    await this.checkHourlyLimit(tx, clientId, now);

    const id = await this.saveTask(tx, clientId, form, now);
    await this.files.attachUploads(tx, clientId, id, form.fileIds);
    await this.files.checkTaskLimits(tx, id);
    if (key !== undefined) {
      // An upsert, because the client may have used this key more than 24 hours ago.
      await tx.taskRequestKey.upsert({
        where: { clientId_requestKey: { clientId, requestKey: key } },
        create: { clientId, requestKey: key, projectId: id, createdAt: now },
        update: { projectId: id, createdAt: now },
      });
    }
    return { created: true, id };
  }

  /** The task this key created in the last 24 hours, or null. */
  private async findByKey(
    db: Prisma.TransactionClient,
    clientId: string,
    requestKey: string | undefined,
    now: Date,
  ): Promise<string | null> {
    if (requestKey === undefined) return null;
    const found = await db.taskRequestKey.findUnique({
      where: { clientId_requestKey: { clientId, requestKey } },
      select: { projectId: true, createdAt: true },
    });
    if (!found || found.createdAt.getTime() <= now.getTime() - REQUEST_KEY_MS) return null;
    return found.projectId;
  }

  /** Refuses when the client's 20th newest task is less than an hour old (work spec 3.18). */
  private async checkHourlyLimit(
    tx: Prisma.TransactionClient,
    clientId: string,
    now: Date,
  ): Promise<void> {
    const oldest = await tx.project.findFirst({
      where: {
        clientId,
        status: { not: ProjectStatus.DRAFT },
        createdAt: { gt: new Date(now.getTime() - HOUR_MS) },
      },
      orderBy: { createdAt: 'desc' },
      skip: MAX_TASKS_PER_HOUR - 1,
      select: { createdAt: true },
    });
    if (!oldest) return;
    const wait = oldest.createdAt.getTime() + HOUR_MS - now.getTime();
    throw new HttpException(
      { message: TOO_MANY_REQUESTS, retryAfter: Math.max(1, Math.ceil(wait / 1000)) },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  /** Work spec 3.7 to 3.10. The same columns as a task made from a draft (3.2). */
  private async saveTask(
    tx: Prisma.TransactionClient,
    clientId: string,
    form: TaskForm,
    now: Date,
  ): Promise<string> {
    const { category } = form.rule;
    const deadline = taskDeadline(form.timing, form.customDate, form.timeZone, now);
    const { id } = await tx.project.create({
      data: {
        projectCode: await newProjectCode(tx),
        clientId,
        title: form.title,
        category: WORK_CATEGORY_FOR[category],
        taskCategory: category,
        outcomeDescription: form.description,
        categoryAnswers: form.answers as Prisma.InputJsonValue,
        extraNotes: form.extraNotes,
        timing: form.timing,
        customDate: form.customDate,
        timelineType: deadline ? TimelineType.DEADLINE : TimelineType.FLEXIBLE,
        deadlineDate: deadline?.date ?? null,
        deadlineAt: deadline?.at ?? null,
        clientTimeZone: form.timeZone,
        urgency: form.urgency,
        termsAcceptedAt: now,
        termsVersion: form.termsVersion,
        refundPolicyVersion: form.refundPolicyVersion,
        status: ProjectStatus.AWAITING_QUOTE,
        progress: 0,
        createdAt: now,
      },
      select: { id: true },
    });
    return id;
  }

  /**
   * What attachUploads and checkTaskLimits would say, for a form that is refused anyway, so
   * that one answer names every wrong field (work spec 3.15).
   */
  private async fileProblem(clientId: string, fileIds: unknown): Promise<string | null> {
    if (!Array.isArray(fileIds)) return FILE_NOT_USABLE;
    if (!fileIds.every((id) => typeof id === 'string' && UUID.test(id))) return FILE_NOT_USABLE;
    const ids = [...new Set(fileIds.map((id: string) => id.toLowerCase()))];
    if (ids.length === 0) return null;
    if (ids.length > MAX_FILES_PER_TASK) return TOO_MANY_TASK_FILES;
    const uploads = await this.prisma.taskUpload.findMany({
      where: { id: { in: ids }, clientId, attachedAt: null },
      select: { sizeBytes: true },
    });
    if (uploads.length !== ids.length) return FILE_NOT_USABLE;
    const total = uploads.reduce((sum, file) => sum + file.sizeBytes, 0);
    return total > MAX_TASK_BYTES ? TASK_FILES_TOO_LARGE : null;
  }

  /** Done after the task is saved: a failure never undoes it (work spec 3.11 and 3.19). */
  private async afterCreate(id: string, clientId: string): Promise<void> {
    try {
      const { title, projectCode } = await this.prisma.project.findUniqueOrThrow({
        where: { id },
        select: { title: true, projectCode: true },
      });
      await this.prisma.notification.create({
        data: {
          userId: clientId,
          category: 'work',
          title: 'Work request received',
          message: `Your work request "${title}" (${projectCode}) has been submitted for review.`,
          projectId: id,
          projectTitle: title,
          actionRoute: `/work/${id}`,
        },
      });
    } catch {
      logProjectAction(this.logger, { projectId: id, action: 'create.notification', ok: false });
    }
    try {
      await this.chatLifecycle.onProjectEvent(id, 'task_submitted', {
        eventId: `task_submitted:${id}`,
      });
    } catch {
      logProjectAction(this.logger, { projectId: id, action: 'create.chat', ok: false });
    }
  }
}
