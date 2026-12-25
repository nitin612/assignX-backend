import {
  BadRequestException,
  GoneException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { AttachmentKind, MessageSenderRole, Prisma, TaskUpload } from '@prisma/client';
import { createHmac } from 'crypto';
import type { Readable } from 'stream';
import { PrismaService } from '../../database/prisma/prisma.service';
import { JwtPayload } from '../auth/decorators/current-user.decorator';
import { checkFileType, cleanFileName } from '../task-drafts/draft-file-type';
import {
  DOWNLOAD_LINK_SECONDS,
  FILE_NOT_FOUND,
  FILE_TOO_LARGE,
  MAX_DRAFT_BYTES,
  MAX_FILE_BYTES,
  MAX_FILES_PER_DRAFT,
  SAVE_FAILED,
  refused,
} from '../task-drafts/draft-files.service';
import { ProjectAccessService, TASK_NOT_FOUND } from './project-access.service';
import { logProjectAction } from './project-log';
import { ProjectStorageService, TASK_FILE_KEY_PREFIXES } from './project-storage.service';

/** Work spec 4.2: the same limits as for a draft. */
export const MAX_FILES_PER_TASK = MAX_FILES_PER_DRAFT;
export const MAX_TASK_BYTES = MAX_DRAFT_BYTES;
/** Work spec 4.13 */
export const MAX_UPLOADS_PER_HOUR = 60;
const HOUR_MS = 60 * 60 * 1000;

export const LINK_EXPIRED = 'this link has expired';
export const TOO_MANY_REQUESTS = 'too many requests';
export const TOO_MANY_TASK_FILES = `a task can hold at most ${MAX_FILES_PER_TASK} files`;
export const TASK_FILES_TOO_LARGE = 'the files on a task can be at most 100 MB together';
export const FILE_NOT_USABLE =
  'every file must be one you uploaded that is not on a task yet; please upload the file again';
export const FILE_NOT_ON_TASK = 'a file to remove is not on this task';

const TOKEN_PURPOSE = 'project-file';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Uploads of one client wait for each other, so allow more than Prisma's 2 and 5 seconds. */
const UPLOAD_TX = { maxWait: 20_000, timeout: 20_000 };

/** The client's own files on a task: the same rows the task details show. No chat files. */
const TASK_FILES = {
  kind: AttachmentKind.BRIEF,
  messageId: null,
} satisfies Prisma.ProjectAttachmentWhereInput;

export interface IncomingFile {
  originalname: string;
  buffer: Buffer;
  size: number;
}

export interface UploadedTaskFile {
  id: string;
  name: string;
  type: string;
  sizeBytes: number;
  addedAt: string;
}

export interface TaskFile {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

/** The client app's ApiProjectFiles. Only the brief exists so far. */
export interface TaskFiles {
  brief: TaskFile[];
  snapshots: never[];
  deliverables: never[];
  qualityReports: never[];
}

export interface TaskFileLink {
  url: string;
  expiresAt: string;
}

export interface TaskFileDownload {
  name: string;
  type: string;
  sizeBytes: number;
  stream: Readable;
}

function fileIdsRefused(reason: string): BadRequestException {
  return new BadRequestException({
    message: 'Some fields are not valid',
    errors: [{ field: 'fileIds', reason }],
  });
}

/** The ids without repeats, or a 400 when one is not an id at all, such as an outside link. */
function checkedIds(fileIds: string[], reason: string): string[] {
  if (!Array.isArray(fileIds) || !fileIds.every((id) => typeof id === 'string' && UUID.test(id))) {
    throw fileIdsRefused(reason);
  }
  return [...new Set(fileIds.map((id) => id.toLowerCase()))];
}

/**
 * Files of a task (work spec section 4). An upload belongs to the client who sent it until it
 * is added to a task. Files are private and open only through a short-lived link.
 */
@Injectable()
export class ProjectFilesService {
  private readonly logger = new Logger('Projects');
  private readonly tokenSecret: string;
  private readonly apiPrefix: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProjectAccessService,
    private readonly storage: ProjectStorageService,
    private readonly jwt: JwtService,
    config: ConfigService,
  ) {
    // A key of its own: a file link is never a sign-in token or a draft's file link.
    this.tokenSecret = createHmac('sha256', config.getOrThrow<string>('JWT_SECRET'))
      .update('project-file-download')
      .digest('base64');
    this.apiPrefix = config.get<string>('api.prefix', 'api/v1');
  }

  /** Keeps one file for the client's next task or edit (work spec 4.1 to 4.3, 4.9 to 4.13). */
  async upload(clientId: string, file: IncomingFile | undefined): Promise<UploadedTaskFile> {
    if (!file) throw refused('send the file in the "file" field');
    if (file.size > MAX_FILE_BYTES) throw refused(FILE_TOO_LARGE);
    const name = cleanFileName(file.originalname ?? '');
    const type = checkFileType(name, file.buffer);
    if (!type.ok) throw refused(type.reason);

    let storageKey: string | null = null;
    let saved: TaskUpload;
    try {
      // Checked before the bytes are written, and again under the lock, where it counts.
      await this.checkHourlyLimit(this.prisma, clientId);
      storageKey = await this.storage.save(clientId, file.buffer, type.extension);
      const data = {
        clientId,
        fileName: name,
        fileType: type.contentType,
        sizeBytes: file.size,
        storageKey,
      };
      saved = await this.prisma.$transaction(async (tx) => {
        const lock = `task-uploads:${clientId}`;
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))::text`;
        await this.checkHourlyLimit(tx, clientId);
        return tx.taskUpload.create({ data });
      }, UPLOAD_TX);
    } catch (error) {
      if (storageKey) await this.removeStored(storageKey);
      logProjectAction(this.logger, { projectId: null, action: 'file.upload', ok: false });
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException(SAVE_FAILED);
    }
    logProjectAction(this.logger, { projectId: null, action: 'file.upload', ok: true });
    return {
      id: saved.id,
      name: saved.fileName,
      type: saved.fileType,
      sizeBytes: saved.sizeBytes,
      addedAt: saved.createdAt.toISOString(),
    };
  }

  /** Work spec 4.6 */
  async list(user: JwtPayload, idOrCode: string): Promise<TaskFiles> {
    const task = await this.access.openTask(user, idOrCode);
    const files = await this.prisma.projectAttachment.findMany({
      where: { projectId: task.id, ...TASK_FILES },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, fileName: true, fileType: true, fileSize: true, createdAt: true },
    });
    return {
      brief: files.map((file) => ({
        id: file.id,
        fileName: file.fileName,
        mimeType: file.fileType,
        sizeBytes: file.fileSize,
        createdAt: file.createdAt.toISOString(),
      })),
      snapshots: [],
      deliverables: [],
      qualityReports: [],
    };
  }

  /** A link to one file that works for 15 minutes (work spec 4.7). */
  async createLink(user: JwtPayload, idOrCode: string, fileId: string): Promise<TaskFileLink> {
    const task = await this.access.openTask(user, idOrCode);
    if (!UUID.test(fileId)) throw new NotFoundException(FILE_NOT_FOUND);
    const file = await this.prisma.projectAttachment.findFirst({
      where: {
        id: fileId,
        projectId: task.id,
        ...TASK_FILES,
        OR: TASK_FILE_KEY_PREFIXES.map((prefix) => ({ storageKey: { startsWith: prefix } })),
      },
      select: { id: true },
    });
    if (!file) throw new NotFoundException(FILE_NOT_FOUND);

    const token = await this.jwt.signAsync(
      { purpose: TOKEN_PURPOSE, fileId: file.id },
      { secret: this.tokenSecret, expiresIn: DOWNLOAD_LINK_SECONDS },
    );
    const { exp } = this.jwt.decode<{ exp: number }>(token);
    return {
      url: `/${this.apiPrefix}/projects/files/download?token=${encodeURIComponent(token)}`,
      expiresAt: new Date(exp * 1000).toISOString(),
    };
  }

  /** The token is checked, then the file is looked up again (work spec 4.7 and 4.12). */
  async openByToken(token: unknown): Promise<TaskFileDownload> {
    const fileId = await this.fileIdOf(token);
    if (!fileId) throw new GoneException(LINK_EXPIRED);
    const file = await this.prisma.projectAttachment.findFirst({
      where: { id: fileId, ...TASK_FILES },
    });
    if (!file?.storageKey) throw new NotFoundException(FILE_NOT_FOUND);
    const stream = await this.storage.open(file.storageKey);
    logProjectAction(this.logger, {
      projectId: file.projectId,
      action: 'file.download',
      ok: stream !== null,
    });
    if (!stream) throw new NotFoundException(FILE_NOT_FOUND);
    return { name: file.fileName, type: file.fileType, sizeBytes: file.fileSize, stream };
  }

  /**
   * Adds the client's uploads to their task, all of them or none (work spec 4.4 and 4.10).
   * Call it inside the transaction that creates or edits the task, then checkTaskLimits.
   *
   * The task's row is locked first and the uploads after it, in the order of their ids. A second
   * request with the same file waits here, then finds it taken. The stored bytes do not move.
   */
  async attachUploads(
    tx: Prisma.TransactionClient,
    clientId: string,
    projectId: string,
    fileIds: string[],
  ): Promise<void> {
    const ids = checkedIds(fileIds, FILE_NOT_USABLE);
    if (ids.length === 0) return;
    if (ids.length > MAX_FILES_PER_TASK) throw fileIdsRefused(TOO_MANY_TASK_FILES);

    const task = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM projects
      WHERE id = ${projectId}::uuid AND client_id = ${clientId}::uuid FOR UPDATE`;
    if (task.length === 0) throw new NotFoundException(TASK_NOT_FOUND);
    const locked = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM task_uploads
      WHERE id = ANY(${ids}::uuid[]) AND client_id = ${clientId}::uuid AND attached_at IS NULL
      ORDER BY id FOR UPDATE`;
    if (locked.length !== ids.length) throw fileIdsRefused(FILE_NOT_USABLE);

    const uploads = await tx.taskUpload.findMany({ where: { id: { in: ids } } });
    await tx.projectAttachment.createMany({
      data: uploads.map((file) => ({
        id: file.id,
        projectId,
        fileName: file.fileName,
        fileUrl: `/${this.apiPrefix}/projects/${projectId}/files/${file.id}`,
        fileType: file.fileType,
        fileSize: file.sizeBytes,
        uploadedBy: clientId,
        uploadedByRole: MessageSenderRole.CLIENT,
        kind: AttachmentKind.BRIEF,
        storageKey: file.storageKey,
        createdAt: file.createdAt,
      })),
    });
    await tx.taskUpload.updateMany({
      where: { id: { in: ids } },
      data: { attachedAt: new Date() },
    });
  }

  /**
   * Removes files from the task, all of them or none. Returns their storage keys: give them to
   * ProjectStorageService.deleteMany after the transaction has committed, never before.
   *
   * The task_uploads row stays, so the file cannot be added again and still counts towards the
   * hourly limit.
   */
  async removeFiles(
    tx: Prisma.TransactionClient,
    projectId: string,
    fileIds: string[],
  ): Promise<string[]> {
    const ids = checkedIds(fileIds, FILE_NOT_ON_TASK);
    if (ids.length === 0) return [];
    await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId}::uuid FOR UPDATE`;
    const where = { id: { in: ids }, projectId, ...TASK_FILES };
    const files = await tx.projectAttachment.findMany({ where, select: { storageKey: true } });
    if (files.length !== ids.length) throw fileIdsRefused(FILE_NOT_ON_TASK);
    await tx.projectAttachment.deleteMany({ where });
    return files.flatMap((file) => (file.storageKey ? [file.storageKey] : []));
  }

  /** Work spec 4.2 and 7.7: counts the files on the task now, so call it after every change. */
  async checkTaskLimits(tx: Prisma.TransactionClient, projectId: string): Promise<void> {
    const totals = await tx.projectAttachment.aggregate({
      where: { projectId, ...TASK_FILES },
      _count: { _all: true },
      _sum: { fileSize: true },
    });
    if (totals._count._all > MAX_FILES_PER_TASK) throw fileIdsRefused(TOO_MANY_TASK_FILES);
    if ((totals._sum.fileSize ?? 0) > MAX_TASK_BYTES) throw fileIdsRefused(TASK_FILES_TOO_LARGE);
  }

  /** Refuses when the client's 60th newest upload is less than an hour old. */
  private async checkHourlyLimit(db: Prisma.TransactionClient, clientId: string): Promise<void> {
    const now = Date.now();
    const oldest = await db.taskUpload.findFirst({
      where: { clientId, createdAt: { gt: new Date(now - HOUR_MS) } },
      orderBy: { createdAt: 'desc' },
      skip: MAX_UPLOADS_PER_HOUR - 1,
      select: { createdAt: true },
    });
    if (!oldest) return;
    const retryAfter = Math.max(1, Math.ceil((oldest.createdAt.getTime() + HOUR_MS - now) / 1000));
    throw new HttpException(
      { message: TOO_MANY_REQUESTS, retryAfter },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }

  /** The file a link is for, or null when the token is expired, changed or not a file link. */
  private async fileIdOf(token: unknown): Promise<string | null> {
    if (typeof token !== 'string' || token.length === 0 || token.length > 2000) return null;
    try {
      const { purpose, fileId } = await this.jwt.verifyAsync<{ purpose?: string; fileId?: string }>(
        token,
        { secret: this.tokenSecret, algorithms: ['HS256'] },
      );
      return purpose === TOKEN_PURPOSE && typeof fileId === 'string' && UUID.test(fileId)
        ? fileId
        : null;
    } catch {
      return null;
    }
  }

  private async removeStored(storageKey: string): Promise<void> {
    const [failed] = await this.storage.deleteMany([storageKey]);
    if (failed) {
      logProjectAction(this.logger, { projectId: null, action: 'file.storage.delete', ok: false });
    }
  }
}
