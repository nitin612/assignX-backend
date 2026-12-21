import { Injectable, Logger } from '@nestjs/common';
import { ChatChannel, MessageSenderRole, ProjectDoerStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma/prisma.service';
import { ChatEvents, ChatRealtimeService, ChatRooms } from './chat-realtime.service';
import { MessageWithRelations } from './chat.serializer';

/** Consecutive messages within this window update one notification (PRD §16.5 batching). */
export const CHAT_NOTIFICATION_BATCH_MS = 10 * 60_000;
export const CHAT_NOTIFICATION_CATEGORY = 'messages';

interface Recipient {
  userId: string;
  title: string;
  /** Null for doers: they never get the client-written project title (BR-001) */
  projectTitle: string | null;
  /** Deep link in the recipient's own app */
  actionRoute: string;
}

/**
 * In-app notifications for chat (CH-010, PRD §16). One recipient gets at most one unread
 * "messages" notification per project in any 10-minute window; later messages update its count.
 * Email after 30 minutes unread needs the email provider (NT-002) and is not sent yet.
 */
@Injectable()
export class ChatNotifierService {
  private readonly logger = new Logger(ChatNotifierService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: ChatRealtimeService,
  ) {}

  /** Call when a message becomes visible to its recipients. Never throws. */
  async onVisibleMessage(m: MessageWithRelations): Promise<void> {
    try {
      const recipients = await this.recipientsFor(m);
      for (const r of recipients) {
        await this.notify(m.projectId, r);
      }
    } catch (e) {
      this.logger.error(
        `Chat notification for message ${m.id} failed: ${e instanceof Error ? e.message : 'unknown'}`,
      );
    }
  }

  private async recipientsFor(m: MessageWithRelations): Promise<Recipient[]> {
    const project = await this.prisma.project.findUnique({
      where: { id: m.projectId },
      select: {
        id: true,
        title: true,
        clientId: true,
        supervisor: { select: { userId: true } },
        doers: {
          where: { status: { in: [ProjectDoerStatus.ACCEPTED, ProjectDoerStatus.COMPLETED] } },
          select: { id: true, doerId: true },
        },
      },
    });
    if (!project) return [];

    const out: Recipient[] = [];
    const isSystem = m.senderRole === MessageSenderRole.SYSTEM;

    if (m.channel === ChatChannel.CLIENT) {
      out.push({
        userId: project.clientId,
        title: 'New message',
        projectTitle: project.title,
        actionRoute: `/projects/${project.id}`,
      });
    }
    // System lines are written to the client; the team already knows what happened.
    if (!isSystem) {
      for (const d of project.doers) {
        out.push({
          userId: d.doerId,
          title:
            m.senderRole === MessageSenderRole.COORDINATOR
              ? 'New message from supervisor'
              : 'New message',
          projectTitle: null,
          actionRoute: `/work/${d.id}`,
        });
      }
      if (project.supervisor?.userId) {
        out.push({
          userId: project.supervisor.userId,
          title: 'New message',
          projectTitle: project.title,
          actionRoute: `/projects/${project.id}`,
        });
      }
    }

    const seen = new Set<string>();
    return out.filter((r) => {
      if (r.userId === m.senderId || seen.has(r.userId)) return false;
      seen.add(r.userId);
      return true;
    });
  }

  private async notify(projectId: string, r: Recipient): Promise<void> {
    const recent = await this.prisma.notification.findFirst({
      where: {
        userId: r.userId,
        projectId,
        category: CHAT_NOTIFICATION_CATEGORY,
        isRead: false,
        createdAt: { gte: new Date(Date.now() - CHAT_NOTIFICATION_BATCH_MS) },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, message: true },
    });

    let id: string;
    if (recent) {
      const count = (parseInt(recent.message, 10) || 1) + 1;
      await this.prisma.notification.update({
        where: { id: recent.id },
        data: { message: `${count} new messages`, title: r.title },
      });
      id = recent.id;
    } else {
      const created = await this.prisma.notification.create({
        data: {
          userId: r.userId,
          category: CHAT_NOTIFICATION_CATEGORY,
          title: r.title,
          message: '1 new message',
          projectId,
          projectTitle: r.projectTitle,
          actionRoute: r.actionRoute,
        },
        select: { id: true },
      });
      id = created.id;
    }

    this.realtime.emit(ChatRooms.user(r.userId), ChatEvents.notificationNew, {
      id,
      category: CHAT_NOTIFICATION_CATEGORY,
      projectId,
    });
  }
}
