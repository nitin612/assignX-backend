import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, ProjectUrgency, TaskDraft, TaskTiming } from '@prisma/client';
import type { Response } from 'express';
import { PrismaService } from '../../database/prisma/prisma.service';
import { DraftRequestContext } from './draft-context.decorator';
import { DraftIdentityService } from './draft-identity.service';
import { logDraftAction } from './draft-log';
import { DraftStorageService } from './draft-storage.service';
import { DraftResponse, toDraftResponse } from './dto/draft.dto';
import {
  TIMING_BY_FORM_VALUE,
  URGENCY_BY_FORM_VALUE,
  categoryRuleBySlug,
} from './task-form.catalog';
import { FieldError, checkDraftChange } from './task-form.validator';

export const DRAFT_NOT_FOUND = 'draft not found';
export const DRAFT_ALREADY_SUBMITTED = 'this draft has already been submitted';
const SAVE_FAILED = 'save failed';

/** Spec 3.5 */
const STEP_MIN = 1;
const STEP_MAX = 6;

/** Fields a new draft can be started with (spec 3.1). */
const START_FIELDS = ['description', 'category'];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalid(errors: FieldError[]): BadRequestException {
  return new BadRequestException({ message: 'Some fields are not valid', errors });
}

/** Trimmed text, or null when empty (spec 3.4 and 4.2). */
function cleanText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const t = value.trim();
  return t === '' ? null : t;
}

/** An empty answer clears the question (spec 3.4). */
function isEmptyAnswer(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return value.trim() === '';
  return Array.isArray(value) && value.length === 0;
}

function cleanAnswer(value: unknown): unknown {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value)) return value.map((v) => (typeof v === 'string' ? v.trim() : v));
  return value;
}

/**
 * Start, read, change and delete the current person's draft (spec sections 1 and 3,
 * plus 4.3, 4.4 and 8.3). "The current draft" comes from DraftIdentityService (AD-4).
 */
@Injectable()
export class DraftsService {
  private readonly logger = new Logger('TaskDrafts');

  constructor(
    private readonly prisma: PrismaService,
    private readonly identity: DraftIdentityService,
    private readonly storage: DraftStorageService,
  ) {}

  /** Spec 3.1 and 3.2: a new draft replaces any unfinished one, with its files. */
  async start(ctx: DraftRequestContext, body: unknown, res: Response): Promise<DraftResponse> {
    if (!isPlainObject(body)) throw invalid([{ field: 'body', reason: 'must be an object' }]);

    const errors: FieldError[] = Object.keys(body)
      .filter((k) => !START_FIELDS.includes(k))
      .map((field) => ({
        field,
        reason: 'cannot be set when starting a draft; change the draft instead',
      }));
    const startFields = Object.fromEntries(
      Object.entries(body).filter(([k]) => START_FIELDS.includes(k)),
    );
    errors.push(...checkDraftChange(null, startFields));
    const description = cleanText(body.description);
    const hasCategory = typeof body.category === 'string' && body.category !== '';
    if (body.description !== undefined && body.description !== null && description === null) {
      errors.push({
        field: 'description',
        reason: 'must contain at least one character that is not a space',
      });
    } else if (description === null && !hasCategory) {
      errors.push({ field: 'description', reason: 'send a description, a category, or both' });
    }
    if (errors.length > 0) throw invalid(errors);

    const previous = await this.identity.findCurrent(ctx);
    const clientId = ctx.user?.sub ?? null;
    const newKey = this.newKey();
    let created: TaskDraft;
    let replaced: string[];
    try {
      ({ created, replaced } = await this.prisma.$transaction(async (tx) => {
        const ids = previous ? [previous.id] : [];
        if (clientId) {
          // One unfinished draft per client (spec 2.7, enforced by a unique index). When the
          // same client starts drafts from two tabs at the same moment, take turns: each new
          // draft replaces the one before it (3.2) instead of failing with a 500.
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${clientId}, 0))::text`;
          const unfinished = await tx.taskDraft.findMany({
            where: { clientId, submittedAt: null },
            select: { id: true },
          });
          for (const { id } of unfinished) if (!ids.includes(id)) ids.push(id);
        }
        if (ids.length > 0) {
          await tx.taskDraft.deleteMany({ where: { id: { in: ids }, submittedAt: null } });
        }
        const draft = await tx.taskDraft.create({
          data: {
            keyHash: newKey.keyHash,
            clientId,
            description,
            category: hasCategory ? categoryRuleBySlug(body.category as string)!.category : null,
          },
        });
        return { created: draft, replaced: ids };
      }));
    } catch (error) {
      logDraftAction(this.logger, { draftId: null, action: 'create', ok: false });
      throw this.saveFailed(error);
    }

    this.identity.refreshKey(res, newKey.key);
    logDraftAction(this.logger, { draftId: created.id, action: 'create', ok: true });
    for (const id of replaced) {
      logDraftAction(this.logger, { draftId: id, action: 'replace', ok: true });
      await this.removeFiles(id);
    }
    return toDraftResponse(created, [], !!ctx.user);
  }

  /** Spec 3.3: opening the draft is not a change (8.3), so nothing is written. */
  async getCurrent(ctx: DraftRequestContext): Promise<{ draft: DraftResponse | null }> {
    const draft = await this.identity.findCurrent(ctx);
    if (!draft) return { draft: null };
    return { draft: await this.respond(draft, ctx) };
  }

  /** Spec 3.4 to 3.13 and 4.3. All or nothing: any wrong field saves nothing (3.10). */
  async change(ctx: DraftRequestContext, body: unknown, res: Response): Promise<DraftResponse> {
    if (!isPlainObject(body)) throw invalid([{ field: 'body', reason: 'must be an object' }]);
    const draft = await this.requireCurrent(ctx);

    const errors = checkDraftChange(draft.category, body);
    if ('step' in body) {
      const step = body.step;
      if (
        typeof step !== 'number' ||
        !Number.isInteger(step) ||
        step < STEP_MIN ||
        step > STEP_MAX
      ) {
        errors.push({
          field: 'step',
          reason: `must be a whole number from ${STEP_MIN} to ${STEP_MAX}`,
        });
      }
    }
    if (errors.length > 0) throw invalid(errors);

    const data: Prisma.TaskDraftUpdateManyMutationInput = { lastChangedAt: new Date() };
    let clearAnswers = false;

    if ('category' in body) {
      const next = cleanText(body.category)
        ? categoryRuleBySlug(body.category as string)!.category
        : null;
      data.category = next;
      clearAnswers = next !== draft.category; // spec 3.7
    }
    if ('description' in body) data.description = cleanText(body.description);
    if ('extraNotes' in body) data.extraNotes = cleanText(body.extraNotes);
    if ('step' in body) data.step = body.step as number;
    if ('timing' in body) {
      data.timing = cleanText(body.timing)
        ? TIMING_BY_FORM_VALUE[body.timing as string]
        : TaskTiming.NO_FIXED_DEADLINE;
    }
    if ('urgency' in body) {
      data.urgency = cleanText(body.urgency)
        ? URGENCY_BY_FORM_VALUE[body.urgency as string]
        : ProjectUrgency.STANDARD;
    }
    if ('customDate' in body) {
      data.customDate = cleanText(body.customDate)
        ? new Date(`${body.customDate as string}T00:00:00Z`)
        : null;
    }
    if ('agreement' in body) {
      const agreement = isPlainObject(body.agreement) ? body.agreement : null;
      if (agreement?.accepted === true) {
        data.termsAcceptedAt = new Date();
        data.termsVersion = cleanText(agreement.termsVersion);
        data.refundPolicyVersion = cleanText(agreement.refundPolicyVersion);
      } else {
        data.termsAcceptedAt = null;
        data.termsVersion = null;
        data.refundPolicyVersion = null;
      }
    }

    const answers = isPlainObject(body.answers) ? body.answers : {};
    const setAnswers: Record<string, unknown> = {};
    const removeAnswers: string[] = [];
    for (const [key, value] of Object.entries(answers)) {
      if (isEmptyAnswer(value)) removeAnswers.push(key);
      else setAnswers[key] = cleanAnswer(value);
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        const updated = await tx.taskDraft.updateMany({
          where: { id: draft.id, submittedAt: null },
          data,
        });
        if (updated.count !== 1) throw new ConflictException(DRAFT_ALREADY_SUBMITTED);
        if (clearAnswers) {
          await tx.$executeRaw`UPDATE task_drafts SET answers = '{}'::jsonb WHERE id = ${draft.id}::uuid`;
        }
        // Spec 3.11: merge answers question by question, so two tabs answering different
        // questions both keep their answers.
        if (Object.keys(setAnswers).length > 0 || removeAnswers.length > 0) {
          await tx.$executeRaw`
            UPDATE task_drafts
            SET answers = (answers || ${JSON.stringify(setAnswers)}::jsonb) - ${removeAnswers}::text[]
            WHERE id = ${draft.id}::uuid`;
        }
      });
    } catch (error) {
      logDraftAction(this.logger, { draftId: draft.id, action: 'update', ok: false });
      if (error instanceof ConflictException) throw error;
      throw this.saveFailed(error);
    }

    logDraftAction(this.logger, { draftId: draft.id, action: 'update', ok: true });
    if (ctx.key && draft.keyHash === ctx.keyHash) {
      this.identity.refreshKey(res, ctx.key); // spec 2.3: 7 days from the last change
    }
    const saved = await this.prisma.taskDraft.findUniqueOrThrow({ where: { id: draft.id } });
    return this.respond(saved, ctx);
  }

  /** Spec 3.9: answers and files go at once, and the browser key stops working. */
  async remove(ctx: DraftRequestContext, res: Response): Promise<{ deleted: true }> {
    const draft = await this.requireCurrent(ctx);
    try {
      const deleted = await this.prisma.taskDraft.deleteMany({
        where: { id: draft.id, submittedAt: null },
      });
      if (deleted.count !== 1) throw new ConflictException(DRAFT_ALREADY_SUBMITTED);
    } catch (error) {
      logDraftAction(this.logger, { draftId: draft.id, action: 'delete', ok: false });
      if (error instanceof ConflictException) throw error;
      throw this.saveFailed(error);
    }
    this.identity.clearKey(res);
    logDraftAction(this.logger, { draftId: draft.id, action: 'delete', ok: true });
    await this.removeFiles(draft.id);
    return { deleted: true };
  }

  /** The current draft, or 409 for a submitted one (3.13), or 404 (1.5). */
  private async requireCurrent(ctx: DraftRequestContext): Promise<TaskDraft> {
    const draft = await this.identity.findCurrent(ctx);
    if (draft) return draft;
    if (ctx.keyHash) {
      const submitted = await this.prisma.taskDraft.findFirst({
        where: { keyHash: ctx.keyHash, submittedAt: { not: null } },
        select: { id: true },
      });
      if (submitted) throw new ConflictException(DRAFT_ALREADY_SUBMITTED);
    }
    throw new NotFoundException(DRAFT_NOT_FOUND);
  }

  private async respond(draft: TaskDraft, ctx: DraftRequestContext): Promise<DraftResponse> {
    const files = await this.prisma.taskDraftFile.findMany({
      where: { draftId: draft.id },
      orderBy: { createdAt: 'asc' },
    });
    return toDraftResponse(draft, files, !!ctx.user);
  }

  /** A new key and its hash, without setting the cookie until the save has worked. */
  private newKey(): { key: string; keyHash: string } {
    let key = '';
    const capture = {
      cookie: (_name: string, value: string) => (key = value),
    } as unknown as Response;
    const { keyHash } = this.identity.issueKey(capture);
    return { key, keyHash };
  }

  private async removeFiles(draftId: string): Promise<void> {
    try {
      await this.storage.deleteDraftFolder(draftId);
    } catch {
      logDraftAction(this.logger, { draftId, action: 'files.delete', ok: false });
    }
  }

  /** Spec 3.12: a failed save is an error and the last saved version stays as it was. */
  private saveFailed(error: unknown): HttpException {
    if (error instanceof HttpException) return error;
    return new InternalServerErrorException(SAVE_FAILED);
  }
}
