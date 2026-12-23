import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { TaskDraftFile } from '@prisma/client';
import { createHmac } from 'crypto';
import type { Response } from 'express';
import type { Readable } from 'stream';
import { PrismaService } from '../../database/prisma/prisma.service';
import { DraftRequestContext } from './draft-context.decorator';
import { checkFileType, cleanFileName } from './draft-file-type';
import { DraftIdentityService } from './draft-identity.service';
import { logDraftAction } from './draft-log';
import { DraftStorageService } from './draft-storage.service';

/** Spec 6.2 */
export const MAX_FILES_PER_DRAFT = 8;
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_DRAFT_BYTES = 100 * 1024 * 1024;
/** Spec 6.6: a download link works for 15 minutes. */
export const DOWNLOAD_LINK_SECONDS = 15 * 60;

export const DRAFT_NOT_FOUND = 'draft not found';
export const FILE_NOT_FOUND = 'file not found';
export const SAVE_FAILED = 'could not save the file, please try again';
export const TOO_MANY_FILES = `a draft can hold at most ${MAX_FILES_PER_DRAFT} files`;
export const FILE_TOO_LARGE = 'a file can be at most 25 MB';
export const DRAFT_TOO_LARGE = 'the files on a draft can be at most 100 MB together';

const TOKEN_PURPOSE = 'draft-file';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface DraftFileResponse {
  id: string;
  name: string;
  type: string;
  sizeBytes: number;
  addedAt: string;
}

export interface UploadedDraftFile {
  originalname: string;
  buffer: Buffer;
  size: number;
}

export interface DraftFileDownload {
  name: string;
  type: string;
  sizeBytes: number;
  stream: Readable;
}

/** A refused file: 400 with the reason as the message (spec 6.9). */
export function refused(reason: string): BadRequestException {
  return new BadRequestException({ message: reason, errors: [{ field: 'file', reason }] });
}

function toResponse(file: TaskDraftFile): DraftFileResponse {
  return {
    id: file.id,
    name: file.fileName,
    type: file.fileType,
    sizeBytes: file.sizeBytes,
    addedAt: file.createdAt.toISOString(),
  };
}

/**
 * Files on the current person's draft (spec section 6). Files stay private on the server disk
 * through DraftStorageService (AD-4) and are only ever downloaded through a short-lived link.
 */
@Injectable()
export class DraftFilesService {
  private readonly logger = new Logger('TaskDrafts');
  private readonly tokenSecret: string;
  private readonly apiPrefix: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly identity: DraftIdentityService,
    private readonly storage: DraftStorageService,
    private readonly jwt: JwtService,
    config: ConfigService,
  ) {
    // A key of its own, so a download link can never be used as a sign-in token or the reverse.
    this.tokenSecret = createHmac('sha256', config.getOrThrow<string>('JWT_SECRET'))
      .update('task-draft-file-download')
      .digest('base64');
    this.apiPrefix = config.get<string>('api.prefix', 'api/v1');
  }

  /** Spec 6.1 to 6.3 and 6.8 to 6.12. */
  async add(
    ctx: DraftRequestContext,
    file: UploadedDraftFile | undefined,
    res: Response,
  ): Promise<DraftFileResponse> {
    if (!file) throw refused('send the file in the "file" field');
    if (file.size > MAX_FILE_BYTES) throw refused(FILE_TOO_LARGE);
    const name = cleanFileName(file.originalname ?? '');
    const type = checkFileType(name, file.buffer);
    if (!type.ok) throw refused(type.reason);

    const draft = await this.identity.findCurrent(ctx);
    if (!draft) throw new NotFoundException(DRAFT_NOT_FOUND);

    let storageKey: string | null = null;
    let saved: TaskDraftFile;
    try {
      saved = await this.prisma.$transaction(
        async (tx) => {
          // Spec 6.12: lock the draft so uploads at the same moment are counted one at a time.
          const locked = await tx.$queryRaw<{ id: string }[]>`
            SELECT id FROM task_drafts WHERE id = ${draft.id}::uuid AND submitted_at IS NULL FOR UPDATE`;
          if (locked.length === 0) throw new NotFoundException(DRAFT_NOT_FOUND);

          const totals = await tx.taskDraftFile.aggregate({
            where: { draftId: draft.id },
            _count: { _all: true },
            _sum: { sizeBytes: true },
          });
          if (totals._count._all >= MAX_FILES_PER_DRAFT) throw refused(TOO_MANY_FILES);
          if ((totals._sum.sizeBytes ?? 0) + file.size > MAX_DRAFT_BYTES)
            throw refused(DRAFT_TOO_LARGE);

          try {
            storageKey = await this.storage.save(draft.id, file.buffer, type.extension);
          } catch {
            throw new ServiceUnavailableException(SAVE_FAILED);
          }
          const row = await tx.taskDraftFile.create({
            data: {
              draftId: draft.id,
              fileName: name,
              fileType: type.contentType,
              sizeBytes: file.size,
              storageKey,
            },
          });
          await tx.taskDraft.update({
            where: { id: draft.id },
            data: { lastChangedAt: new Date() },
          });
          return row;
        },
        { timeout: 60_000 },
      );
    } catch (error) {
      if (storageKey) await this.removeStored(draft.id, storageKey);
      logDraftAction(this.logger, { draftId: draft.id, action: 'file.add', ok: false });
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException(SAVE_FAILED);
    }

    this.refreshCookie(ctx, draft.keyHash, res);
    logDraftAction(this.logger, { draftId: draft.id, action: 'file.add', ok: true });
    return toResponse(saved);
  }

  /** Spec 6.4 */
  async list(ctx: DraftRequestContext): Promise<DraftFileResponse[]> {
    const draft = await this.identity.findCurrent(ctx);
    if (!draft) throw new NotFoundException(DRAFT_NOT_FOUND);
    const files = await this.prisma.taskDraftFile.findMany({
      where: { draftId: draft.id },
      orderBy: { createdAt: 'asc' },
      take: MAX_FILES_PER_DRAFT,
    });
    return files.map(toResponse);
  }

  /** Spec 6.6: a link to one file of the person's own draft, valid for 15 minutes. */
  async createLink(
    ctx: DraftRequestContext,
    fileId: string,
  ): Promise<{ url: string; expiresAt: string }> {
    const file = await this.ownFile(ctx, fileId);
    const token = await this.jwt.signAsync(
      { purpose: TOKEN_PURPOSE, fileId: file.id },
      { secret: this.tokenSecret, expiresIn: DOWNLOAD_LINK_SECONDS },
    );
    const { exp } = this.jwt.decode<{ exp: number }>(token);
    return {
      url: `/${this.apiPrefix}/task-drafts/files/download?token=${encodeURIComponent(token)}`,
      expiresAt: new Date(exp * 1000).toISOString(),
    };
  }

  /** Spec 6.6 and 6.7. The token is checked, then the file is looked up again. */
  async openByToken(token: unknown): Promise<DraftFileDownload> {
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
    // One answer for a bad, expired or used-up link, so it reveals nothing.
    if (!fileId || !UUID.test(fileId)) throw new NotFoundException(FILE_NOT_FOUND);

    const file = await this.prisma.taskDraftFile.findUnique({ where: { id: fileId } });
    if (!file) throw new NotFoundException(FILE_NOT_FOUND);
    const stream = await this.storage.open(file.storageKey);
    if (!stream) throw new NotFoundException(FILE_NOT_FOUND);
    logDraftAction(this.logger, { draftId: file.draftId, action: 'file.download', ok: true });
    return { name: file.fileName, type: file.fileType, sizeBytes: file.sizeBytes, stream };
  }

  /** Spec 6.5: the row goes first, then the stored bytes. */
  async remove(
    ctx: DraftRequestContext,
    fileId: string,
    res: Response,
  ): Promise<{ deleted: true }> {
    const file = await this.ownFile(ctx, fileId);
    const draftId = file.draftId;
    const keyHash = await this.prisma.$transaction(async (tx) => {
      const deleted = await tx.taskDraftFile.deleteMany({ where: { id: file.id, draftId } });
      if (deleted.count !== 1) throw new NotFoundException(FILE_NOT_FOUND);
      const draft = await tx.taskDraft.update({
        where: { id: draftId },
        data: { lastChangedAt: new Date() },
        select: { keyHash: true },
      });
      return draft.keyHash;
    });
    await this.removeStored(draftId, file.storageKey);
    this.refreshCookie(ctx, keyHash, res);
    logDraftAction(this.logger, { draftId, action: 'file.remove', ok: true });
    return { deleted: true };
  }

  /** A file of the current person's draft. Another person's file id gives the same 404. */
  private async ownFile(ctx: DraftRequestContext, fileId: string): Promise<TaskDraftFile> {
    const draft = await this.identity.findCurrent(ctx);
    if (!draft) throw new NotFoundException(DRAFT_NOT_FOUND);
    if (!UUID.test(fileId)) throw new NotFoundException(FILE_NOT_FOUND);
    const file = await this.prisma.taskDraftFile.findFirst({
      where: { id: fileId, draftId: draft.id },
    });
    if (!file) throw new NotFoundException(FILE_NOT_FOUND);
    return file;
  }

  /** Spec 2.3 and 8.3: a change keeps the browser key for 7 more days. */
  private refreshCookie(
    ctx: DraftRequestContext,
    draftKeyHash: string | null,
    res: Response,
  ): void {
    if (ctx.key && ctx.keyHash && draftKeyHash === ctx.keyHash)
      this.identity.refreshKey(res, ctx.key);
  }

  private async removeStored(draftId: string, storageKey: string): Promise<void> {
    try {
      await this.storage.delete(storageKey);
    } catch {
      logDraftAction(this.logger, { draftId, action: 'file.storage.delete', ok: false });
    }
  }
}
