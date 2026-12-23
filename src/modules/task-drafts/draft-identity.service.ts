import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, TaskDraft } from '@prisma/client';
import { createHash, randomBytes } from 'crypto';
import type { CookieOptions, Response } from 'express';
import { PrismaService } from '../../database/prisma/prisma.service';
import { DraftRequestContext } from './draft-context.decorator';
import { logDraftAction } from './draft-log';
import { DraftStorageService } from './draft-storage.service';

/** Spec 2.1 to 2.3 */
export const DRAFT_COOKIE_NAME = 'ax_draft';
export const DRAFT_KEY_BYTES = 32;
export const DRAFT_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** 32 bytes in base64url without padding is always 43 characters. */
const KEY_FORMAT = /^[A-Za-z0-9_-]{43}$/;

type Db = PrismaService | Prisma.TransactionClient;

/** SHA-256 of the key, as hex. The raw key is never stored (spec 2.4). */
export function hashDraftKey(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex');
}

/** The key from a cookie value, or undefined when it is missing or not a valid key. */
export function readDraftKey(cookieValue: unknown): string | undefined {
  return typeof cookieValue === 'string' && KEY_FORMAT.test(cookieValue) ? cookieValue : undefined;
}

export interface LinkResult {
  /** The account's single unfinished draft after linking. */
  kept: TaskDraft;
  /** The draft deleted to keep one per account, if any. Its files must be removed after commit. */
  removedDraftId: string | null;
}

/**
 * Recognises the same person across visits (spec section 2) and finds "the current
 * person's draft". Callers turn a null result into 404 "draft not found" (spec 1.5).
 */
@Injectable()
export class DraftIdentityService {
  private readonly logger = new Logger('TaskDrafts');
  private readonly cookieOptions: CookieOptions;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: DraftStorageService,
    config: ConfigService,
  ) {
    const nodeEnv = config.get<string>('nodeEnv', 'development');
    const apiPrefix = config.get<string>('api.prefix', 'api/v1').replace(/^\/+|\/+$/g, '');
    this.cookieOptions = {
      httpOnly: true,
      sameSite: 'lax',
      secure: nodeEnv !== 'development' && nodeEnv !== 'test',
      path: `/${apiPrefix}`,
    };
  }

  /** Creates a new key, sets it in the cookie and returns it with its hash (spec 2.1). */
  issueKey(res: Response): { key: string; keyHash: string } {
    const key = randomBytes(DRAFT_KEY_BYTES).toString('base64url');
    this.refreshKey(res, key);
    return { key, keyHash: hashDraftKey(key) };
  }

  /** Sets the cookie again so its 7 days count from this change (spec 2.3). */
  refreshKey(res: Response, key: string): void {
    res.cookie(DRAFT_COOKIE_NAME, key, { ...this.cookieOptions, maxAge: DRAFT_COOKIE_MAX_AGE_MS });
  }

  /** Removes the cookie from the browser. */
  clearKey(res: Response): void {
    res.clearCookie(DRAFT_COOKIE_NAME, this.cookieOptions);
  }

  /**
   * The current person's unfinished draft, or null (spec 2.2, 2.5, 2.6, 2.9, 2.10).
   *
   * - Signed in: the account's unfinished draft. If the browser's key matches an unlinked
   *   unfinished draft, that draft is linked to the account first (spec 2.5, 2.8).
   * - Guest: the unlinked unfinished draft whose key hash matches. A draft linked to an
   *   account never opens with the key alone (spec 2.6).
   *
   * Linking runs in its own transaction, then the files of a draft removed by linking are
   * deleted. `tx` is used for the final read only, so call this before your own writes.
   */
  async findCurrent(
    ctx: DraftRequestContext,
    tx?: Prisma.TransactionClient,
  ): Promise<TaskDraft | null> {
    const db: Db = tx ?? this.prisma;
    const userId = ctx.user?.sub;

    if (!userId) {
      if (!ctx.keyHash) return null;
      return db.taskDraft.findFirst({
        where: { keyHash: ctx.keyHash, clientId: null, submittedAt: null },
      });
    }

    if (ctx.keyHash) {
      const browserDraft = await this.prisma.taskDraft.findFirst({
        where: { keyHash: ctx.keyHash, clientId: null, submittedAt: null },
      });
      if (browserDraft) {
        await this.linkInOwnTransaction(browserDraft, userId);
      }
    }

    return db.taskDraft.findFirst({ where: { clientId: userId, submittedAt: null } });
  }

  /**
   * Links a draft to an account inside the caller's transaction (spec 2.5). If the account
   * already has another unfinished draft, the one changed most recently is kept and the
   * other is deleted, with its file rows (spec 2.8). On a tie the account's draft is kept.
   * The caller removes the files of `removedDraftId` from storage after the commit.
   */
  async linkToAccount(
    draft: TaskDraft,
    userId: string,
    tx: Prisma.TransactionClient,
  ): Promise<LinkResult> {
    const existing = await tx.taskDraft.findFirst({
      where: { clientId: userId, submittedAt: null, id: { not: draft.id } },
    });

    if (existing && existing.lastChangedAt >= draft.lastChangedAt) {
      await tx.taskDraft.delete({ where: { id: draft.id } });
      return { kept: existing, removedDraftId: draft.id };
    }

    if (existing) {
      await tx.taskDraft.delete({ where: { id: existing.id } });
    }
    const linked = await tx.taskDraft.updateMany({
      where: { id: draft.id, clientId: null, submittedAt: null },
      data: { clientId: userId },
    });
    if (linked.count !== 1) {
      throw new Error('Draft changed while it was being linked');
    }
    const kept = await tx.taskDraft.findUniqueOrThrow({ where: { id: draft.id } });
    return { kept, removedDraftId: existing?.id ?? null };
  }

  private async linkInOwnTransaction(draft: TaskDraft, userId: string): Promise<void> {
    let result: LinkResult;
    try {
      result = await this.prisma.$transaction((tx) => this.linkToAccount(draft, userId, tx));
    } catch {
      // Usually another request linked or changed it at the same moment. The account's
      // draft is read next either way, so this request goes on without linking.
      logDraftAction(this.logger, { draftId: draft.id, action: 'link', ok: false });
      return;
    }
    logDraftAction(this.logger, { draftId: result.kept.id, action: 'link', ok: true });

    if (result.removedDraftId) {
      try {
        await this.storage.deleteDraftFolder(result.removedDraftId);
        logDraftAction(this.logger, {
          draftId: result.removedDraftId,
          action: 'link.remove_other',
          ok: true,
        });
      } catch {
        logDraftAction(this.logger, {
          draftId: result.removedDraftId,
          action: 'link.remove_other',
          ok: false,
        });
      }
    }
  }
}
