import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma/prisma.service';
import { logProjectAction } from './project-log';
import { ProjectStorageService } from './project-storage.service';

/** Work spec 4.8 (A10): an upload that is not on a task is kept for 7 days. */
export const UPLOAD_KEEP_DAYS = 7;
/** Uploads read per query, so a large backlog never becomes one long query or transaction. */
export const CLEANUP_BATCH_SIZE = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

export type UploadCleanupGroup = 'unused' | 'attached';

export interface UploadCleanupResult {
  /** Upload rows deleted in both groups. Only an unused upload loses its stored file too. */
  deleted: number;
  failed: number;
}

/**
 * The daily clean-up of uploads (work spec 4.8, 9.5, 9.6).
 *
 * 1. Uploads created more than 7 days ago that are not on a task: the stored file and the row go.
 * 2. Uploads added to a task more than 7 days ago: only the row goes. The stored file belongs to
 *    the task and is never touched.
 *
 * Every upload is handled on its own. One that fails stays as it is and is tried again on the
 * next run. Logs hold counts and results only (9.4).
 */
@Injectable()
export class UploadCleanupService {
  private readonly logger = new Logger('Projects');
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: ProjectStorageService,
  ) {}

  /** Every day at 03:30 India time, after the draft clean-up at 03:00 (work spec 9.5). */
  @Cron('30 3 * * *', { name: 'task-uploads-cleanup', timeZone: 'Asia/Kolkata' })
  async scheduledRun(): Promise<void> {
    if (this.running) return; // a slow run is never overlapped by the next one
    this.running = true;
    try {
      await this.runOnce(new Date());
    } catch {
      logProjectAction(this.logger, { projectId: null, action: 'cleanup.run', ok: false });
    } finally {
      this.running = false;
    }
  }

  /** One full clean-up as of `now`. Tests call it with a fixed clock. */
  async runOnce(now: Date = new Date()): Promise<UploadCleanupResult> {
    const cutoff = new Date(now.getTime() - UPLOAD_KEEP_DAYS * DAY_MS);
    const unused = await this.runGroup(
      'unused',
      { attachedAt: null, createdAt: { lt: cutoff } },
      (id) => this.deleteUnused(id, cutoff),
    );
    const attached = await this.runGroup('attached', { attachedAt: { lt: cutoff } }, (id) =>
      this.deleteAttachedRow(id, cutoff),
    );
    return {
      deleted: unused.deleted + attached.deleted,
      failed: unused.failed + attached.failed,
    };
  }

  private async runGroup(
    group: UploadCleanupGroup,
    where: Prisma.TaskUploadWhereInput,
    remove: (id: string) => Promise<boolean>,
  ): Promise<UploadCleanupResult> {
    const counts: UploadCleanupResult = { deleted: 0, failed: 0 };
    let after: string | undefined;
    for (;;) {
      // Walk by id, so an upload that failed is not picked up again in the same run.
      const batch = await this.prisma.taskUpload.findMany({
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
          logProjectAction(this.logger, { projectId: null, action: 'cleanup.delete', ok: false });
        }
      }
      if (batch.length < CLEANUP_BATCH_SIZE) break;
      after = batch[batch.length - 1].id;
    }
    this.logger.log(
      JSON.stringify({
        event: 'task_upload_cleanup',
        group,
        deleted: counts.deleted,
        failed: counts.failed,
        at: new Date().toISOString(),
      }),
    );
    return counts;
  }

  /**
   * Group 1. The row is locked first and checked again. ProjectFilesService.attachUploads locks
   * the same row, so a file being added to a task is skipped here, and an add that comes later
   * waits and then finds no upload. If the stored file cannot be deleted, the row stays.
   */
  private async deleteUnused(id: string, cutoff: Date): Promise<boolean> {
    return this.prisma.$transaction(
      async (tx) => {
        const [upload] = await tx.$queryRaw<{ client_id: string; storage_key: string }[]>`
          SELECT client_id::text AS client_id, storage_key
          FROM task_uploads
          WHERE id = ${id}::uuid
            AND attached_at IS NULL
            AND created_at < ${cutoff}
          FOR UPDATE SKIP LOCKED`;
        if (!upload) return false; // on a task now, already deleted, or busy right now
        await this.checkOwnFile(tx, upload.client_id, upload.storage_key);
        await this.storage.delete(upload.storage_key);
        await tx.taskUpload.delete({ where: { id } });
        return true;
      },
      { timeout: 30_000 },
    );
  }

  /**
   * A deleted file cannot be brought back, so a row with wrong data must not cost a client a
   * file: the key has to be in this client's own upload folder and on no task. ProjectStorage
   * would also accept a key in task-drafts/, where tasks made from a draft keep their files.
   */
  private async checkOwnFile(
    tx: Prisma.TransactionClient,
    clientId: string,
    storageKey: string,
  ): Promise<void> {
    if (!storageKey.startsWith(`task-files/${clientId}/`)) {
      throw new Error('Not a file of this upload');
    }
    if ((await tx.projectAttachment.count({ where: { storageKey } })) > 0) {
      throw new Error('The file is on a task');
    }
  }

  /** Group 2: the row only. The task keeps the file. */
  private async deleteAttachedRow(id: string, cutoff: Date): Promise<boolean> {
    const deleted = await this.prisma.taskUpload.deleteMany({
      where: { id, attachedAt: { lt: cutoff } },
    });
    return deleted.count === 1;
  }
}
