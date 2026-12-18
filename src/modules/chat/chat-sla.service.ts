import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MessageState, Role, UserStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma/prisma.service';
import { ChatEvents, ChatRealtimeService, ChatRooms } from './chat-realtime.service';
import { HOLD_SLA_ESCALATE_MS, HOLD_SLA_SUPERVISOR_MS } from './chat.constants';

export const CHAT_SLA_INTERVAL_MS = 60_000;
/** Supervisor portal page that lists held messages */
const MODERATION_ROUTE = '/moderation';

export type OverdueLevel = 'supervisor' | 'qqd';

export interface ModerationOverdueEvent {
  level: OverdueLevel;
  /** Messages that crossed this level's threshold in this pass */
  count: number;
  messageIds: string[];
}

/**
 * Hold SLA (CH-003, PRD §13.4): a held message must be reviewed within 15 minutes.
 * At 15 minutes the project's supervisor is alerted (QQD instead when there is none);
 * at 30 minutes every QQD member is alerted. Each message triggers each level once.
 * Runs every minute when CHAT_SLA_JOB_ENABLED=true; one API instance should run it.
 */
@Injectable()
export class ChatSlaService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ChatSlaService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: ChatRealtimeService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit(): void {
    if (!this.config.get<boolean>('chat.slaJobEnabled', false)) return;
    this.timer = setInterval(() => void this.tick(), CHAT_SLA_INTERVAL_MS);
    this.timer.unref();
    this.logger.log('Hold SLA job started');
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.runOnce();
    } catch (e) {
      this.logger.error(`Hold SLA pass failed: ${e instanceof Error ? e.message : 'unknown'}`);
    } finally {
      this.running = false;
    }
  }

  /** One pass. Returns how many messages crossed each threshold. */
  async runOnce(now = new Date()): Promise<{ notified: number; escalated: number }> {
    const qqdIds = await this.qqdUserIds();

    // Level 1: 15 minutes, to the project's supervisor (or QQD when there is none).
    const due = await this.prisma.message.findMany({
      where: {
        state: MessageState.HELD,
        slaNotifiedAt: null,
        createdAt: { lte: new Date(now.getTime() - HOLD_SLA_SUPERVISOR_MS) },
      },
      select: { id: true, project: { select: { supervisor: { select: { userId: true } } } } },
      orderBy: { createdAt: 'asc' },
    });
    const byRecipient = new Map<string, string[]>();
    for (const m of due) {
      const to = m.project.supervisor?.userId ? [m.project.supervisor.userId] : qqdIds;
      for (const userId of to) byRecipient.set(userId, [...(byRecipient.get(userId) ?? []), m.id]);
    }
    const notified = await this.mark(
      due.map((m) => m.id),
      'slaNotifiedAt',
      now,
    );
    for (const [userId, ids] of byRecipient) {
      await this.alert(
        userId,
        'supervisor',
        ids.filter((id) => notified.has(id)),
      );
    }

    // Level 2: 30 minutes, to every QQD member.
    const overdue = await this.prisma.message.findMany({
      where: {
        state: MessageState.HELD,
        slaEscalatedAt: null,
        createdAt: { lte: new Date(now.getTime() - HOLD_SLA_ESCALATE_MS) },
      },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    const escalated = await this.mark(
      overdue.map((m) => m.id),
      'slaEscalatedAt',
      now,
    );
    const escalatedIds = overdue.map((m) => m.id).filter((id) => escalated.has(id));
    for (const userId of qqdIds) await this.alert(userId, 'qqd', escalatedIds);

    return { notified: notified.size, escalated: escalated.size };
  }

  /**
   * Stamps the marker on each message that still lacks it. Conditional per id, so two
   * instances running the job at once never alert twice for the same message.
   */
  private async mark(
    ids: string[],
    field: 'slaNotifiedAt' | 'slaEscalatedAt',
    now: Date,
  ): Promise<Set<string>> {
    const won = new Set<string>();
    for (const id of ids) {
      const res = await this.prisma.message.updateMany({
        where: { id, state: MessageState.HELD, [field]: null },
        data: { [field]: now },
      });
      if (res.count === 1) won.add(id);
    }
    return won;
  }

  private async alert(userId: string, level: OverdueLevel, messageIds: string[]): Promise<void> {
    if (messageIds.length === 0) return;
    const count = messageIds.length;
    const plural = count === 1 ? 'message has' : 'messages have';
    await this.prisma.notification.create({
      data: {
        userId,
        category: 'approvals',
        title: level === 'qqd' ? 'Held messages escalated' : 'Held messages need review',
        message:
          level === 'qqd'
            ? `${count} held ${plural} waited over 30 minutes`
            : `${count} held ${plural} waited over 15 minutes`,
        actionRoute: MODERATION_ROUTE,
      },
    });
    const event: ModerationOverdueEvent = { level, count, messageIds };
    this.realtime.emit(ChatRooms.user(userId), ChatEvents.moderationOverdue, event);
  }

  private async qqdUserIds(): Promise<string[]> {
    const rows = await this.prisma.user.findMany({
      where: { role: Role.QQD, status: UserStatus.ACTIVE },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }
}
