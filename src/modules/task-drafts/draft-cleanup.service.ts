import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma/prisma.service';
import { logDraftAction } from './draft-log';
import { DraftStorageService } from './draft-storage.service';

/** Spec 8.2 and 8.4 (A11): drafts and submitted draft records are kept for 7 days. */
export const DRAFT_KEEP_DAYS = 7;
/** Drafts read per query, so a large backlog never becomes one long query or transaction. */
export const CLEANUP_BATCH_SIZE = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

export type CleanupGroup = 'unfinished' | 'submitted' | 'deleted_account';

export interface CleanupGroupResult {
  deleted: number;
  failed: number;
}

export type CleanupResult = Record<CleanupGroup, CleanupGroupResult>;

/**
 * The daily clean-up of task drafts (spec 8.2, 8.4, 8.5, 8.8).
 *
 * 1. Unfinished drafts with no change for 7 days: the files and the row go.
 * 2. Submitted drafts 7 days after submission: only the row goes. The files stay, because the
 *    task's attachments use the same storage keys.
 * 3. Unfinished drafts of accounts marked as deleted: the files and the row go at once.
 *
 * Every draft is handled on its own. A draft that fails stays as it is and is tried again on
 * the next run. Logs hold counts and draft ids only (8.6, 8.7).
 */
@Injectable()
export class DraftCleanupService {
  private readonly logger = new Logger('TaskDrafts');
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: DraftStorageService,
  ) {}

  /** Every day at 03:00 India time (spec 8.2: at least once a day). */
  @Cron('0 3 * * *', { name: 'task-drafts-cleanup', timeZone: 'Asia/Kolkata' })
  async scheduledRun(): Promise<void> {
    if (this.running) return; // a slow run is never overlapped by the next one
    this.running = true;
    try {
      await this.runOnce(new Date());
    } catch {
      logDraftAction(this.logger, { draftId: null, action: 'cleanup.run', ok: false });
    } finally {
      this.running = false;
    }
  }

  /** One full clean-up as of `now`. Tests call it with a fixed clock. */
  async runOnce(now: Date = new Date()): Promise<CleanupResult> {
    const cutoff = new Date(now.getTime() - DRAFT_KEEP_DAYS * DAY_MS);
    const result: CleanupResult = {
      unfinished: await this.runGroup(
        'unfinished',
        { submittedAt: null, lastChangedAt: { lt: cutoff } },
        (id) => this.deleteUnfinished(id, cutoff),
      ),
      submitted: await this.runGroup('submitted', { submittedAt: { lt: cutoff } }, (id) =>
        this.deleteSubmitted(id, cutoff),
      ),
      deleted_account: await this.runGroup(
        'deleted_account',
        { submittedAt: null, client: { deletedAt: { not: null } } },
        (id) => this.deleteUnfinished(id, cutoff),
      ),
    };
    return result;
  }

  private async runGroup(
    group: CleanupGroup,
    where: Prisma.TaskDraftWhereInput,
    remove: (id: string) => Promise<boolean>,
  ): Promise<CleanupGroupResult> {
    const counts: CleanupGroupResult = { deleted: 0, failed: 0 };
    let after: string | undefined;
    for (;;) {
      // Walk by id, so a draft that failed is not picked up again in the same run.
      const batch = await this.prisma.taskDraft.findMany({
        where: after ? { AND: [where, { id: { gt: after } }] } : where,
        select: { id: true },
        orderBy: { id: 'asc' },
        take: CLEANUP_BATCH_SIZE,
      });
      for (const { id } of batch) {
        try {
          if (await remove(id)) counts.deleted += 1;
        } catch {
          counts.failed += 1;
          logDraftAction(this.logger, { draftId: id, action: 'cleanup.delete', ok: false });
        }
      }
      if (batch.length < CLEANUP_BATCH_SIZE) break;
      after = batch[batch.length - 1].id;
    }
    this.logger.log(
      JSON.stringify({
        event: 'task_draft_cleanup',
        group,
        deleted: counts.deleted,
        failed: counts.failed,
        at: new Date().toISOString(),
      }),
    );
    return counts;
  }

  /**
   * Groups 1 and 3. The row is locked first and checked again, so a submit at the same moment
   * either finishes before (the draft is then submitted and skipped) or finds no draft. Files
   * are deleted while the lock is held; if that fails, the row stays for the next run.
   */
  private async deleteUnfinished(id: string, cutoff: Date): Promise<boolean> {
    return this.prisma.$transaction(
      async (tx) => {
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT d.id::text AS id
          FROM task_drafts d
          LEFT JOIN users u ON u.id = d.client_id
          WHERE d.id = ${id}::uuid
            AND d.submitted_at IS NULL
            AND (d.last_changed_at < ${cutoff} OR u.deleted_at IS NOT NULL)
          FOR UPDATE OF d SKIP LOCKED`;
        if (locked.length === 0) return false; // changed, submitted, or busy right now
        await this.storage.deleteDraftFolder(id);
        await tx.taskDraft.delete({ where: { id } }); // file rows go with it (cascade)
        return true;
      },
      { timeout: 30_000 },
    );
  }

  /** Group 2: the row only. The task keeps the files (spec 8.4). */
  private async deleteSubmitted(id: string, cutoff: Date): Promise<boolean> {
    const deleted = await this.prisma.taskDraft.deleteMany({
      where: { id, submittedAt: { lt: cutoff } },
    });
    return deleted.count === 1;
  }
}
