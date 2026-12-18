import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AttachmentKind,
  ChatChannel,
  HeldReason,
  MessageSenderRole,
  MessageState,
  Prisma,
  ProjectDoerStatus,
  Role,
} from '@prisma/client';
import * as fs from 'fs';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { PrismaService } from '../../database/prisma/prisma.service';
import { JwtPayload } from '../auth/decorators/current-user.decorator';
import { ChatAccessService } from './chat-access.service';
import { ChatEvents, ChatRealtimeService, ChatRooms } from './chat-realtime.service';
import { ChatNotifierService } from './chat-notifier.service';
import { ChatScreeningService, screeningScopeFor } from './chat-screening.service';
import {
  CHAT_ATTACHMENT_MAX_BYTES,
  CHAT_ATTACHMENT_MIME_ALLOWLIST,
  CATEGORY_DISCIPLINE,
  HISTORY_PAGE_SIZE,
  HOLD_SLA_SUPERVISOR_MS,
  RATE_LIMIT_MAX_MESSAGES,
  RATE_LIMIT_WINDOW_MS,
  SCREENING_CONTEXT_MESSAGES,
  SYSTEM_MESSAGE_TEMPLATES,
  SystemEvent,
} from './chat.constants';
import {
  audiencesForChannel,
  expertLabel,
  isMessageVisible,
  MESSAGE_INCLUDE,
  MessageWithRelations,
  serializeMessage,
  SerializedMessage,
  visibilityWhere,
} from './chat.serializer';
import { ChatAccess, ChatAudience, toWireChannel } from './chat.types';
import {
  BulkModerateDto,
  HeldQueueQueryDto,
  ListMessagesQueryDto,
  ModerateMessageDto,
  SendMessageDto,
} from './dto/chat.dto';

export interface HeldStats {
  count: number;
  /** Age of the oldest held message; null when the queue is empty */
  oldestAgeSeconds: number | null;
  /** Held longer than the 15-minute SLA */
  overdueCount: number;
  byReason: Record<Lowercase<HeldReason>, number>;
}

export interface BulkModerateResult {
  id: string;
  ok: boolean;
  error?: { status: number; message: string };
}

const toLowerReason = (r: HeldReason) => r.toLowerCase() as Lowercase<HeldReason>;

export interface UploadedChatFile {
  originalname?: string;
  mimetype?: string;
  size?: number;
  buffer?: Buffer;
}

/** 429 carrying a retry-after value (PRD §18.7). */
export class ChatRateLimitException extends HttpException {
  constructor(public readonly retryAfterSeconds: number) {
    super(
      {
        message: `You are sending messages too quickly. Try again in ${retryAfterSeconds}s.`,
        retryAfter: retryAfterSeconds,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

const isUniqueViolation = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);
  private readonly apiPrefix: string;
  private readonly storageRoot: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ChatAccessService,
    private readonly screening: ChatScreeningService,
    private readonly realtime: ChatRealtimeService,
    private readonly notifier: ChatNotifierService,
    config: ConfigService,
  ) {
    this.apiPrefix = config.get<string>('api.prefix', 'api/v1');
    this.storageRoot = path.resolve(config.get<string>('chat.storageDir', 'storage'));
  }

  // ---------------------------------------------------------------------------
  // Serialisation helpers
  // ---------------------------------------------------------------------------

  private serialize(m: MessageWithRelations, audience: ChatAudience, viewerId: string | null) {
    return serializeMessage(m, { audience, viewerId, apiPrefix: this.apiPrefix });
  }

  private serializeFor(m: MessageWithRelations, access: ChatAccess): SerializedMessage {
    return this.serialize(m, access.audience, access.userId);
  }

  private assertReadable(access: ChatAccess, channel: ChatChannel): void {
    // A channel the caller may not read is indistinguishable from a missing project.
    if (!access.readable.includes(channel)) throw new NotFoundException('Project not found');
  }

  private assertWritable(access: ChatAccess, channel: ChatChannel): MessageSenderRole {
    this.assertReadable(access, channel);
    if (access.blocked[channel] === 'read_only') {
      throw new UnprocessableEntityException('This conversation is closed');
    }
    if (!access.senderRole || !access.writable.includes(channel)) {
      throw new ForbiddenException('Not permitted');
    }
    return access.senderRole;
  }

  // ---------------------------------------------------------------------------
  // Chat metadata
  // ---------------------------------------------------------------------------

  async getChatMeta(user: JwtPayload, projectIdOrCode: string) {
    const access = await this.access.resolve(projectIdOrCode, user);
    const { project } = access;

    const experts = await this.prisma.projectDoer.findMany({
      where: {
        projectId: project.id,
        status: { in: [ProjectDoerStatus.ACCEPTED, ProjectDoerStatus.COMPLETED] },
      },
      orderBy: { acceptedAt: 'asc' },
      select: {
        doerId: true,
        discipline: true,
        doer: { select: { fullName: true, doerProfile: { select: { doerCode: true } } } },
      },
    });

    const participants: Array<Record<string, unknown>> = [
      {
        role: 'client',
        label: access.audience === 'client' ? null : 'Client',
        isYou: access.audience === 'client',
      },
      {
        role: 'coordinator',
        label: access.audience === 'doer' ? 'Supervisor' : 'Coordinator',
        isYou: access.senderRole === MessageSenderRole.COORDINATOR,
      },
      ...experts.map((e) => {
        const p: Record<string, unknown> = {
          role: 'expert',
          label: expertLabel(e.discipline || CATEGORY_DISCIPLINE[project.category]),
          isYou: e.doerId === user.sub,
        };
        if (access.audience !== 'client') p.doerCode = e.doer.doerProfile?.doerCode ?? null;
        if (access.audience === 'staff') {
          p.userId = e.doerId;
          p.name = e.doer.fullName;
        }
        return p;
      }),
    ];

    const channelInfo = (c: ChatChannel) => ({
      canRead: access.readable.includes(c),
      canSend: access.writable.includes(c) && access.senderRole !== null,
      // Why the composer is disabled (CH-007); null when sendable or the channel is not readable.
      blockedReason: access.readable.includes(c) ? (access.blocked[c] ?? null) : null,
    });

    return {
      projectId: project.id,
      projectCode: project.projectCode,
      title: project.title,
      status: project.status,
      readOnly: access.readOnly,
      canModerate: access.canModerate,
      you: {
        role: access.senderRole ? access.senderRole.toLowerCase() : null,
        ...(access.audience === 'doer'
          ? { label: expertLabel(access.discipline), doerCode: access.doerCode }
          : {}),
      },
      channels: {
        client: channelInfo(ChatChannel.CLIENT),
        internal: channelInfo(ChatChannel.INTERNAL),
      },
      participants,
    };
  }

  // ---------------------------------------------------------------------------
  // History
  // ---------------------------------------------------------------------------

  async getHistory(
    user: JwtPayload,
    projectIdOrCode: string,
    channel: ChatChannel,
    query: ListMessagesQueryDto,
  ) {
    const access = await this.access.resolve(projectIdOrCode, user);
    this.assertReadable(access, channel);
    const projectId = access.project.id;
    const limit = query.limit ?? HISTORY_PAGE_SIZE;

    let cursorWhere: Prisma.MessageWhereInput = {};
    if (query.before) {
      const cursor = await this.prisma.message.findFirst({
        where: { id: query.before, projectId, channel },
        select: { id: true, createdAt: true },
      });
      if (!cursor) throw new BadRequestException('Invalid cursor');
      cursorWhere = {
        OR: [
          { createdAt: { lt: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { lt: cursor.id } },
        ],
      };
    }

    const rows = await this.prisma.message.findMany({
      where: {
        AND: [{ projectId, channel }, visibilityWhere(access.audience, user.sub), cursorWhere],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      include: MESSAGE_INCLUDE,
    });

    const hasMore = rows.length > limit;
    // Return oldest-first so the page renders top to bottom; server time is authoritative.
    const page = rows.slice(0, limit).reverse();

    return {
      channel: toWireChannel(channel),
      messages: page.map((m) => this.serializeFor(m, access)),
      hasMore,
      nextCursor: hasMore && page.length ? page[0].id : null,
      readOnly: access.readOnly,
      canSend: access.writable.includes(channel) && access.senderRole !== null,
    };
  }

  // ---------------------------------------------------------------------------
  // Send
  // ---------------------------------------------------------------------------

  async sendMessage(
    user: JwtPayload,
    projectIdOrCode: string,
    channel: ChatChannel,
    dto: SendMessageDto,
  ): Promise<SerializedMessage> {
    const access = await this.access.resolve(projectIdOrCode, user);
    const senderRole = this.assertWritable(access, channel);
    const projectId = access.project.id;

    const body = dto.body.trim();
    const attachmentIds = [...new Set(dto.attachmentIds ?? [])];
    if (!body && attachmentIds.length === 0) {
      throw new BadRequestException('Message cannot be empty');
    }

    // Idempotent resend from an offline queue
    if (dto.clientMessageId) {
      const existing = await this.findByClientMessageId(user.sub, dto.clientMessageId);
      if (existing) return this.idempotentResult(existing, projectId, channel, access);
    }

    await this.enforceRateLimit(user.sub);

    const attachments = attachmentIds.length
      ? await this.prisma.projectAttachment.findMany({
          where: {
            id: { in: attachmentIds },
            projectId,
            kind: AttachmentKind.CHAT,
            messageId: null,
            uploadedBy: user.sub,
          },
          select: { id: true, fileName: true },
        })
      : [];
    if (attachments.length !== attachmentIds.length) {
      throw new BadRequestException('One or more attachments are invalid or already sent');
    }

    // Screening can be switched off by config (CHAT_SCREENING_ENABLED); then nothing is held.
    const scope = this.screening.enabled ? screeningScopeFor(senderRole, channel) : null;
    const discipline = senderRole === MessageSenderRole.EXPERT ? access.discipline : null;

    let created: { id: string; createdAt: Date };
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const m = await tx.message.create({
          data: {
            projectId,
            channel,
            senderRole,
            senderId: user.sub,
            discipline,
            body,
            // FR-CH-006: a screened message is held back (PENDING) until a verdict exists.
            state: scope ? MessageState.PENDING : MessageState.DELIVERED,
            clientMessageId: dto.clientMessageId ?? null,
          },
          select: { id: true, createdAt: true },
        });
        if (attachments.length) {
          const linked = await tx.projectAttachment.updateMany({
            where: { id: { in: attachments.map((a) => a.id) }, messageId: null },
            data: { messageId: m.id },
          });
          if (linked.count !== attachments.length) {
            throw new ConflictException('One or more attachments were already sent');
          }
        }
        return m;
      });
    } catch (e) {
      if (dto.clientMessageId && isUniqueViolation(e)) {
        const existing = await this.findByClientMessageId(user.sub, dto.clientMessageId);
        if (existing) return this.idempotentResult(existing, projectId, channel, access);
      }
      throw e;
    }

    if (scope) {
      const context = await this.screeningContext(projectId, channel, created);
      const verdict = await this.screening.screen({
        body,
        attachmentNames: attachments.map((a) => a.fileName),
        scope,
        category: access.project.category,
        senderLabel: senderRole === MessageSenderRole.EXPERT ? expertLabel(discipline) : 'Client',
        context,
      });

      await this.prisma.message.update({
        where: { id: created.id },
        data:
          verdict.verdict === 'allow'
            ? { state: MessageState.DELIVERED, screenedAt: new Date() }
            : {
                state: MessageState.HELD,
                heldReason: verdict.reason,
                screeningNote: verdict.note,
                screenedAt: new Date(),
              },
      });
    }

    const message = await this.prisma.message.findUniqueOrThrow({
      where: { id: created.id },
      include: MESSAGE_INCLUDE,
    });

    if (message.state === MessageState.HELD) {
      this.publishHeld(message, access.project.supervisorUserId);
    } else {
      this.publishVisible(message);
      await this.notifier.onVisibleMessage(message);
    }

    return this.serializeFor(message, access);
  }

  private findByClientMessageId(senderId: string, clientMessageId: string) {
    return this.prisma.message.findUnique({
      where: { senderId_clientMessageId: { senderId, clientMessageId } },
      include: MESSAGE_INCLUDE,
    });
  }

  private idempotentResult(
    existing: MessageWithRelations,
    projectId: string,
    channel: ChatChannel,
    access: ChatAccess,
  ): SerializedMessage {
    if (existing.projectId !== projectId || existing.channel !== channel) {
      throw new ConflictException('clientMessageId was already used for a different conversation');
    }
    return this.serializeFor(existing, access);
  }

  private async enforceRateLimit(senderId: string): Promise<void> {
    const now = Date.now();
    const recent = await this.prisma.message.findMany({
      where: { senderId, createdAt: { gte: new Date(now - RATE_LIMIT_WINDOW_MS) } },
      select: { createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: RATE_LIMIT_MAX_MESSAGES,
    });
    if (recent.length >= RATE_LIMIT_MAX_MESSAGES) {
      const oldest = recent[recent.length - 1].createdAt.getTime();
      const retryAfter = Math.max(1, Math.ceil((oldest + RATE_LIMIT_WINDOW_MS - now) / 1000));
      throw new ChatRateLimitException(retryAfter);
    }
  }

  /** The last five visible messages before this one, for screening context (PRD §13.4). */
  private async screeningContext(
    projectId: string,
    channel: ChatChannel,
    current: { id: string; createdAt: Date },
  ) {
    const rows = await this.prisma.message.findMany({
      where: {
        projectId,
        channel,
        id: { not: current.id },
        createdAt: { lte: current.createdAt },
        state: { in: [MessageState.DELIVERED, MessageState.APPROVED] },
      },
      orderBy: { createdAt: 'desc' },
      take: SCREENING_CONTEXT_MESSAGES,
      select: { senderRole: true, discipline: true, body: true },
    });
    const label = (r: (typeof rows)[number]) => {
      switch (r.senderRole) {
        case MessageSenderRole.CLIENT:
          return 'Client';
        case MessageSenderRole.COORDINATOR:
          return 'Coordinator';
        case MessageSenderRole.EXPERT:
          return expertLabel(r.discipline);
        case MessageSenderRole.SUPPORT:
          return 'Support';
        default:
          return 'System';
      }
    };
    return rows.reverse().map((r) => ({ label: label(r), body: r.body }));
  }

  // ---------------------------------------------------------------------------
  // Realtime fan-out
  // ---------------------------------------------------------------------------

  /** Delivered or approved message: every reader of the channel may see it. */
  private publishVisible(m: MessageWithRelations): void {
    const senderRoom = m.senderId ? ChatRooms.user(m.senderId) : undefined;

    for (const audience of audiencesForChannel(m.channel)) {
      this.realtime.emit(
        ChatRooms.project(m.projectId, m.channel, audience),
        ChatEvents.messageNew,
        this.serialize(m, audience, null),
        senderRoom,
      );
    }

    if (m.senderId) {
      // The sender's own copy resolves from "sending" to "sent" on all their devices.
      this.realtime.emit(
        ChatRooms.user(m.senderId),
        ChatEvents.messageUpdated,
        this.serialize(m, this.senderAudience(m.senderRole), m.senderId),
      );
    }
  }

  /** Held message: only the sender and moderators learn of it (FR-CH-007). */
  private publishHeld(m: MessageWithRelations, supervisorUserId: string | null): void {
    if (m.senderId) {
      this.realtime.emit(
        ChatRooms.user(m.senderId),
        ChatEvents.messageUpdated,
        this.serialize(m, this.senderAudience(m.senderRole), m.senderId),
      );
    }

    const staffView = this.serialize(m, 'staff', null);
    this.realtime.emit(
      ChatRooms.project(m.projectId, m.channel, 'staff'),
      ChatEvents.messageNew,
      staffView,
    );

    const queueRooms = [ChatRooms.moderation];
    if (supervisorUserId) queueRooms.push(ChatRooms.user(supervisorUserId));
    this.realtime.emit(queueRooms, ChatEvents.moderationHeld, staffView);
  }

  private senderAudience(role: MessageSenderRole): ChatAudience {
    if (role === MessageSenderRole.CLIENT) return 'client';
    if (role === MessageSenderRole.EXPERT) return 'doer';
    return 'staff';
  }

  // ---------------------------------------------------------------------------
  // Moderation
  // ---------------------------------------------------------------------------

  async getHeldQueue(user: JwtPayload, query: HeldQueueQueryDto) {
    const where = this.heldWhere(user, query.projectId);

    const [rows, total] = await Promise.all([
      this.prisma.message.findMany({
        where,
        orderBy: { createdAt: 'asc' }, // oldest first: 15-minute SLA
        take: query.limit ?? HISTORY_PAGE_SIZE,
        include: {
          ...MESSAGE_INCLUDE,
          project: { select: { id: true, projectCode: true, title: true, category: true } },
        },
      }),
      this.prisma.message.count({ where }),
    ]);

    const now = Date.now();
    return {
      total,
      items: rows.map(({ project, ...m }) => ({
        project,
        waitingMinutes: Math.floor((now - m.createdAt.getTime()) / 60_000),
        message: this.serialize(m, 'staff', user.sub),
      })),
    };
  }

  /** Queue health for the portal badge and dashboard (CH-003). Same scope as the queue. */
  async getHeldStats(user: JwtPayload): Promise<HeldStats> {
    const where = this.heldWhere(user);
    const [count, oldest, overdueCount, grouped] = await Promise.all([
      this.prisma.message.count({ where }),
      this.prisma.message.findFirst({
        where,
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true },
      }),
      this.prisma.message.count({
        where: { ...where, createdAt: { lte: new Date(Date.now() - HOLD_SLA_SUPERVISOR_MS) } },
      }),
      this.prisma.message.groupBy({ by: ['heldReason'], where, _count: { _all: true } }),
    ]);

    const byReason = Object.fromEntries(
      Object.values(HeldReason).map((r) => [r.toLowerCase(), 0]),
    ) as HeldStats['byReason'];
    for (const g of grouped) {
      if (g.heldReason) byReason[toLowerReason(g.heldReason)] = g._count._all;
    }
    return {
      count,
      oldestAgeSeconds: oldest
        ? Math.floor((Date.now() - oldest.createdAt.getTime()) / 1000)
        : null,
      overdueCount,
      byReason,
    };
  }

  /**
   * Applies one action to many held messages, each on its own (and audited on its own).
   * One failure never stops the rest; every id gets a result, in the order given.
   */
  async moderateMany(user: JwtPayload, dto: BulkModerateDto, ip?: string) {
    const results: BulkModerateResult[] = [];
    for (const id of dto.ids) {
      try {
        await this.moderate(user, id, { action: dto.action, note: dto.note }, ip);
        results.push({ id, ok: true });
      } catch (e) {
        if (!(e instanceof HttpException)) throw e;
        results.push({ id, ok: false, error: { status: e.getStatus(), message: e.message } });
      }
    }
    return { results };
  }

  private heldWhere(user: JwtPayload, projectId?: string): Prisma.MessageWhereInput {
    return {
      state: MessageState.HELD,
      ...(projectId ? { projectId } : {}),
      // Supervisors only see their assigned projects; QQD, Support and Admin see everything.
      ...(user.role === Role.SUPERVISOR ? { project: { supervisor: { userId: user.sub } } } : {}),
    };
  }

  async moderate(user: JwtPayload, messageId: string, dto: ModerateMessageDto, ip?: string) {
    const target = await this.prisma.message.findUnique({
      where: { id: messageId },
      select: { id: true, projectId: true, state: true, heldReason: true },
    });
    if (!target) throw new NotFoundException('Message not found');

    const access = await this.access.resolve(target.projectId, user);
    if (!access.canModerate) throw new NotFoundException('Message not found');
    if (target.state !== MessageState.HELD) {
      throw new ConflictException('Message is not awaiting moderation');
    }

    const nextState = dto.action === 'approve' ? MessageState.APPROVED : MessageState.REMOVED;
    const now = new Date();

    const message = await this.prisma.$transaction(async (tx) => {
      // Conditional update guards against two moderators acting at once.
      const res = await tx.message.updateMany({
        where: { id: messageId, state: MessageState.HELD },
        data: {
          state: nextState,
          moderatedById: user.sub,
          moderatedAt: now,
          moderationNote: dto.note ?? null,
        },
      });
      if (res.count === 0) throw new ConflictException('Message is not awaiting moderation');

      await tx.auditLog.create({
        data: {
          actorId: user.sub,
          role: user.role,
          action: `chat.message.${dto.action}`,
          targetType: 'message',
          targetId: messageId,
          beforeJson: { state: target.state, heldReason: target.heldReason },
          afterJson: { state: nextState, note: dto.note ?? null, projectId: target.projectId },
          ip: ip ?? null,
        },
      });

      return tx.message.findUniqueOrThrow({ where: { id: messageId }, include: MESSAGE_INCLUDE });
    });

    this.publishModeration(message, access.project.supervisorUserId);
    if (message.state === MessageState.APPROVED) {
      // Held messages notify nobody; once approved, recipients hear about it (CH-010).
      await this.notifier.onVisibleMessage(message);
    }
    return this.serialize(message, 'staff', user.sub);
  }

  private publishModeration(m: MessageWithRelations, supervisorUserId: string | null): void {
    const staffView = this.serialize(m, 'staff', null);

    if (m.state === MessageState.APPROVED) {
      // Recipients now see it, in its original time order (createdAt is unchanged).
      const senderRoom = m.senderId ? ChatRooms.user(m.senderId) : undefined;
      for (const audience of audiencesForChannel(m.channel)) {
        if (audience === 'staff') continue;
        this.realtime.emit(
          ChatRooms.project(m.projectId, m.channel, audience),
          ChatEvents.messageNew,
          this.serialize(m, audience, null),
          senderRoom,
        );
      }
      if (m.senderId) {
        this.realtime.emit(
          ChatRooms.user(m.senderId),
          ChatEvents.messageUpdated,
          this.serialize(m, this.senderAudience(m.senderRole), m.senderId),
        );
      }
    } else if (m.senderId) {
      // Removed: fades from the sender's view; recipients never knew it existed.
      this.realtime.emit(ChatRooms.user(m.senderId), ChatEvents.messageRemoved, {
        id: m.id,
        projectId: m.projectId,
        channel: toWireChannel(m.channel),
      });
    }

    this.realtime.emit(
      ChatRooms.project(m.projectId, m.channel, 'staff'),
      ChatEvents.messageUpdated,
      staffView,
    );
    const queueRooms = [ChatRooms.moderation];
    if (supervisorUserId) queueRooms.push(ChatRooms.user(supervisorUserId));
    this.realtime.emit(queueRooms, ChatEvents.moderationResolved, {
      id: m.id,
      projectId: m.projectId,
      state: m.state.toLowerCase(),
    });
  }

  // ---------------------------------------------------------------------------
  // System messages (PRD §13.3), for use by lifecycle modules
  // ---------------------------------------------------------------------------

  /**
   * Posts a centred system line in the client thread. With `eventId`, a repeat of the same
   * event returns the existing line and publishes nothing (CH-002). Prefer
   * ChatLifecycleService.onProjectEvent, which also announces the project change.
   */
  async postSystemMessage(
    projectId: string,
    event: SystemEvent,
    params: { discipline?: string } = {},
    eventId?: string,
  ): Promise<SerializedMessage> {
    let message: MessageWithRelations;
    try {
      message = await this.prisma.message.create({
        data: {
          projectId,
          channel: ChatChannel.CLIENT,
          senderRole: MessageSenderRole.SYSTEM,
          body: SYSTEM_MESSAGE_TEMPLATES[event](params),
          systemEvent: event,
          systemEventId: eventId ?? null,
          state: MessageState.DELIVERED,
        },
        include: MESSAGE_INCLUDE,
      });
    } catch (e) {
      if (eventId && isUniqueViolation(e)) {
        const existing = await this.prisma.message.findUniqueOrThrow({
          where: { systemEventId: eventId },
          include: MESSAGE_INCLUDE,
        });
        return this.serialize(existing, 'staff', null);
      }
      throw e;
    }
    this.publishVisible(message);
    await this.notifier.onVisibleMessage(message);
    return this.serialize(message, 'staff', null);
  }

  // ---------------------------------------------------------------------------
  // Attachments (private storage, access-checked download)
  // ---------------------------------------------------------------------------

  async uploadAttachment(user: JwtPayload, projectIdOrCode: string, file: UploadedChatFile) {
    const access = await this.access.resolve(projectIdOrCode, user);
    if (access.readOnly) throw new UnprocessableEntityException('This conversation is closed');
    if (!access.senderRole || access.writable.length === 0)
      throw new ForbiddenException('Not permitted');

    if (!file?.buffer) throw new BadRequestException('File is required');
    const size = file.size ?? file.buffer.length;
    if (size > CHAT_ATTACHMENT_MAX_BYTES) throw new PayloadTooLargeException('File is too large');
    const mime = (file.mimetype ?? '').toLowerCase();
    if (!CHAT_ATTACHMENT_MIME_ALLOWLIST.has(mime)) {
      throw new UnsupportedMediaTypeException('This file type is not allowed');
    }

    const displayName = this.cleanFileName(file.originalname);
    const diskName = displayName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-100);
    const id = uuidv4();
    const storageKey = `chat/${access.project.id}/${id}-${diskName}`;
    const absolute = this.resolveStoragePath(storageKey);

    await fs.promises.mkdir(path.dirname(absolute), { recursive: true });
    await fs.promises.writeFile(absolute, file.buffer);

    try {
      const attachment = await this.prisma.projectAttachment.create({
        data: {
          id,
          projectId: access.project.id,
          fileName: displayName,
          fileUrl: `/${this.apiPrefix}/projects/${access.project.id}/chat/attachments/${id}`,
          fileType: mime,
          fileSize: size,
          uploadedBy: user.sub,
          uploadedByRole: access.senderRole,
          kind: AttachmentKind.CHAT,
          storageKey,
        },
        select: { id: true, fileName: true, fileType: true, fileSize: true },
      });
      return attachment;
    } catch (e) {
      await fs.promises.unlink(absolute).catch(() => undefined);
      throw e;
    }
  }

  async getAttachmentFile(user: JwtPayload, projectIdOrCode: string, attachmentId: string) {
    const access = await this.access.resolve(projectIdOrCode, user);
    const attachment = await this.prisma.projectAttachment.findFirst({
      where: { id: attachmentId, projectId: access.project.id, kind: AttachmentKind.CHAT },
      include: { message: { select: { senderId: true, state: true, channel: true } } },
    });
    if (!attachment?.storageKey) throw new NotFoundException('File not found');

    if (attachment.message) {
      // A file on a held message is exactly as invisible as the message itself.
      if (
        !access.readable.includes(attachment.message.channel) ||
        !isMessageVisible(attachment.message, access.audience, user.sub)
      ) {
        throw new NotFoundException('File not found');
      }
    } else if (attachment.uploadedBy !== user.sub && access.audience !== 'staff') {
      throw new NotFoundException('File not found');
    }

    const absolute = this.resolveStoragePath(attachment.storageKey);
    try {
      await fs.promises.access(absolute, fs.constants.R_OK);
    } catch {
      this.logger.error(`Attachment ${attachment.id} missing from storage`);
      throw new NotFoundException('File not found');
    }

    return { absolutePath: absolute, fileName: attachment.fileName, fileType: attachment.fileType };
  }

  private cleanFileName(name: string | undefined): string {
    const base = path.basename((name ?? '').replace(/\\/g, '/'));
    // eslint-disable-next-line no-control-regex
    const cleaned = base
      .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '')
      .trim()
      .slice(0, 200);
    return cleaned || 'attachment';
  }

  private resolveStoragePath(storageKey: string): string {
    const absolute = path.resolve(this.storageRoot, storageKey);
    if (!absolute.startsWith(this.storageRoot + path.sep)) {
      throw new BadRequestException('Invalid storage path');
    }
    return absolute;
  }
}
