import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ChatChannel,
  MessageState,
  Prisma,
  ProjectDoerStatus,
  ProjectStatus,
  Role,
  WorkCategory,
} from '@prisma/client';
import { PrismaService } from '../../database/prisma/prisma.service';
import { JwtPayload } from '../auth/decorators/current-user.decorator';
import { ChatAccessService } from './chat-access.service';
import { ChatEvents, ChatRealtimeService, ChatRooms } from './chat-realtime.service';
import { MESSAGE_INCLUDE, serializeMessage } from './chat.serializer';
import { ChatAudience, fromWireChannel, toWireChannel, WireChannel } from './chat.types';
import { MarkReadDto } from './dto/chat-inbox.dto';

export const INBOX_PREVIEW_MAX = 120;
export const INBOX_PROJECT_LIMIT = 100;

const PRE_PAYMENT: ProjectStatus[] = [
  ProjectStatus.UNDER_REVIEW,
  ProjectStatus.AWAITING_QUOTE,
  ProjectStatus.AWAITING_PAYMENT,
];

export interface InboxItem {
  projectId: string;
  projectCode: string;
  /** Client-written title. Null for doers, who must not see client-authored text here (BR-001). */
  title: string | null;
  category: WorkCategory;
  /** Lowercase ProjectStatus */
  status: string;
  channel: WireChannel;
  last: {
    id: string;
    kind: 'message' | 'system';
    /** Audience label ("Coordinator", "Design Expert"); null for own and system messages */
    senderLabel: string | null;
    isOwn: boolean;
    preview: string;
    createdAt: string;
  } | null;
  unreadCount: number;
  /** Latest activity: the last message, else the project's own update time */
  updatedAt: string;
  /** Doers only: their own assignment id, the key of the doer app's task page. */
  workId?: string;
}

interface Scope {
  audience: ChatAudience;
  channels: ChatChannel[];
  where: Prisma.ProjectWhereInput;
}

/**
 * Chat inbox and per-reader unread state (CH-004, PRD §9.2 unread dot).
 * Unread = visible to the reader, not their own, created after their read marker.
 * Read markers are private: nothing here is exposed to other participants.
 */
@Injectable()
export class ChatInboxService {
  private readonly apiPrefix: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ChatAccessService,
    private readonly realtime: ChatRealtimeService,
    config: ConfigService,
  ) {
    this.apiPrefix = config.get<string>('api.prefix', 'api/v1');
  }

  /** Which projects and channels appear in a role's inbox. Support and Admin use the queues. */
  private scopeFor(user: JwtPayload): Scope | null {
    const both = [ChatChannel.CLIENT, ChatChannel.INTERNAL];
    switch (user.role as Role) {
      case Role.CLIENT:
        return {
          audience: 'client',
          channels: [ChatChannel.CLIENT],
          where: { clientId: user.sub, status: { not: ProjectStatus.DRAFT } },
        };
      case Role.DOER:
        return {
          audience: 'doer',
          channels: both,
          where: {
            doers: {
              some: {
                doerId: user.sub,
                status: { in: [ProjectDoerStatus.ACCEPTED, ProjectDoerStatus.COMPLETED] },
              },
            },
          },
        };
      case Role.SUPERVISOR:
        return { audience: 'staff', channels: both, where: { supervisor: { userId: user.sub } } };
      case Role.QQD:
        return {
          audience: 'staff',
          channels: [ChatChannel.CLIENT],
          where: { status: { in: PRE_PAYMENT } },
        };
      default:
        return null;
    }
  }

  /** States a reader of this audience sees (staff also see held messages awaiting them). */
  private static readableStates(audience: ChatAudience): Prisma.Sql {
    return audience === 'staff'
      ? Prisma.sql`m.state IN ('DELIVERED', 'APPROVED', 'HELD')`
      : Prisma.sql`m.state IN ('DELIVERED', 'APPROVED')`;
  }

  private static channelsSql(channels: ChatChannel[]): Prisma.Sql {
    // Enum literals, never user input.
    return Prisma.raw(channels.map((c) => `'${c}'`).join(', '));
  }

  async getInbox(user: JwtPayload): Promise<{ items: InboxItem[]; totalUnread: number }> {
    const scope = this.scopeFor(user);
    if (!scope) return { items: [], totalUnread: 0 };

    const projects = await this.prisma.project.findMany({
      where: scope.where,
      orderBy: { updatedAt: 'desc' },
      take: INBOX_PROJECT_LIMIT,
      select: {
        id: true,
        projectCode: true,
        title: true,
        category: true,
        status: true,
        updatedAt: true,
        ...(scope.audience === 'doer'
          ? { doers: { where: { doerId: user.sub }, select: { id: true }, take: 1 } }
          : {}),
      },
    });
    if (projects.length === 0) return { items: [], totalUnread: 0 };

    const ids = Prisma.join(projects.map((p) => Prisma.sql`${p.id}::uuid`));
    const channels = ChatInboxService.channelsSql(scope.channels);
    const me = Prisma.sql`${user.sub}::uuid`;

    // Own pending/held messages are visible to their sender, so they may be the last line.
    const lastVisible =
      scope.audience === 'staff'
        ? ChatInboxService.readableStates('staff')
        : Prisma.sql`(${ChatInboxService.readableStates(scope.audience)}
            OR (m.sender_id = ${me} AND m.state IN ('PENDING', 'HELD')))`;

    const [lastRows, unreadRows] = await Promise.all([
      this.prisma.$queryRaw<Array<{ id: string }>>`
        SELECT DISTINCT ON (m.project_id, m.channel) m.id
        FROM messages m
        WHERE m.project_id IN (${ids}) AND m.channel IN (${channels}) AND ${lastVisible}
        ORDER BY m.project_id, m.channel, m.created_at DESC, m.id DESC`,
      this.prisma.$queryRaw<Array<{ project_id: string; channel: ChatChannel; unread: number }>>`
        SELECT m.project_id, m.channel, COUNT(*)::int AS unread
        FROM messages m
        LEFT JOIN chat_reads r
          ON r.user_id = ${me} AND r.project_id = m.project_id AND r.channel = m.channel
        WHERE m.project_id IN (${ids}) AND m.channel IN (${channels})
          AND ${ChatInboxService.readableStates(scope.audience)}
          AND (m.sender_id IS NULL OR m.sender_id <> ${me})
          AND (r.last_read_at IS NULL OR m.created_at > r.last_read_at)
        GROUP BY m.project_id, m.channel`,
    ]);

    const lastMessages = lastRows.length
      ? await this.prisma.message.findMany({
          where: { id: { in: lastRows.map((r) => r.id) } },
          include: MESSAGE_INCLUDE,
        })
      : [];
    const lastByThread = new Map(lastMessages.map((m) => [`${m.projectId}:${m.channel}`, m]));
    const unreadByThread = new Map(
      unreadRows.map((r) => [`${r.project_id}:${r.channel}`, Number(r.unread)]),
    );

    const items: InboxItem[] = [];
    for (const p of projects) {
      for (const channel of scope.channels) {
        const key = `${p.id}:${channel}`;
        const m = lastByThread.get(key);
        let last: InboxItem['last'] = null;
        if (m) {
          const s = serializeMessage(m, {
            audience: scope.audience,
            viewerId: user.sub,
            apiPrefix: this.apiPrefix,
          });
          const text =
            s.body || (s.attachments[0] ? `Attachment: ${s.attachments[0].fileName}` : '');
          last = {
            id: s.id,
            kind: s.kind,
            senderLabel: s.sender.label,
            isOwn: s.sender.isOwn,
            preview: text.slice(0, INBOX_PREVIEW_MAX),
            createdAt: s.createdAt,
          };
        }
        items.push({
          projectId: p.id,
          projectCode: p.projectCode,
          title: scope.audience === 'doer' ? null : p.title,
          category: p.category,
          status: p.status.toLowerCase(),
          channel: toWireChannel(channel),
          last,
          unreadCount: unreadByThread.get(key) ?? 0,
          updatedAt: (last?.createdAt ?? p.updatedAt.toISOString()) as string,
          ...(scope.audience === 'doer' && 'doers' in p && p.doers[0]
            ? { workId: p.doers[0].id }
            : {}),
        });
      }
    }

    items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return { items, totalUnread: items.reduce((n, i) => n + i.unreadCount, 0) };
  }

  /**
   * Moves the reader's marker forward to `lastReadMessageId` (never back), then tells the
   * reader's other devices the new unread count with `chat:read`.
   */
  async markRead(user: JwtPayload, projectIdOrCode: string, dto: MarkReadDto): Promise<void> {
    const access = await this.access.resolve(projectIdOrCode, user);
    const channel = fromWireChannel(dto.channel);
    if (!access.readable.includes(channel)) throw new NotFoundException('Project not found');
    const projectId = access.project.id;

    const message = await this.prisma.message.findFirst({
      where: { id: dto.lastReadMessageId, projectId, channel },
      select: { id: true, createdAt: true },
    });
    if (!message) throw new BadRequestException('Message is not in this conversation');

    const key = { userId: user.sub, projectId, channel };
    const existing = await this.prisma.chatRead.findUnique({
      where: { userId_projectId_channel: key },
      select: { lastReadAt: true },
    });
    let lastReadAt = existing?.lastReadAt ?? null;
    if (!lastReadAt || message.createdAt > lastReadAt) {
      await this.prisma.chatRead.upsert({
        where: { userId_projectId_channel: key },
        create: { ...key, lastReadMessageId: message.id, lastReadAt: message.createdAt },
        update: { lastReadMessageId: message.id, lastReadAt: message.createdAt },
      });
      lastReadAt = message.createdAt;
    }

    const readable: MessageState[] =
      access.audience === 'staff'
        ? [MessageState.DELIVERED, MessageState.APPROVED, MessageState.HELD]
        : [MessageState.DELIVERED, MessageState.APPROVED];
    const unreadCount = await this.prisma.message.count({
      where: {
        projectId,
        channel,
        state: { in: readable },
        createdAt: { gt: lastReadAt },
        OR: [{ senderId: null }, { senderId: { not: user.sub } }],
      },
    });

    this.realtime.emit(ChatRooms.user(user.sub), ChatEvents.read, {
      projectId,
      channel: dto.channel,
      unreadCount,
    });
  }
}
