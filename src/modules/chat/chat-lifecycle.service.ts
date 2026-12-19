import { Injectable, Logger } from '@nestjs/common';
import { ChatChannel, ProjectDoerStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma/prisma.service';
import { ChatAccessService, READ_ONLY_STATUSES } from './chat-access.service';
import { ChatEvents, ChatRealtimeService, ChatRooms } from './chat-realtime.service';
import { SystemEvent } from './chat.constants';
import { audiencesForChannel } from './chat.serializer';
import { ChatService } from './chat.service';

/** Payload of `project:updated`: the same for every audience, nothing internal. */
export interface ProjectUpdatedEvent {
  projectId: string;
  projectCode: string;
  /** Lowercase ProjectStatus, e.g. "in_progress" */
  status: string;
  readOnly: boolean;
}

/**
 * The one entry point lifecycle modules call when a project changes (CH-002, PRD §13.3).
 * It posts the client-thread system line and tells every open chat to refresh its state.
 *
 * Call sites today: task submission (WorkService). Quote, payment, assignment, revision,
 * delivery, approval, flag and cancel call `onProjectEvent` when those modules exist.
 * Supervisor assignment and doer reassignment never post a line (§13.3 RULE): they call
 * `notifyProjectChanged` only.
 */
@Injectable()
export class ChatLifecycleService {
  private readonly logger = new Logger(ChatLifecycleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly chat: ChatService,
    private readonly access: ChatAccessService,
    private readonly realtime: ChatRealtimeService,
  ) {}

  /**
   * Posts the system message for `event`, then announces the change. Never throws: the
   * lifecycle action has already happened and must not fail because chat could not post.
   * `eventId` makes it idempotent (same id, one message); pass one for every real event.
   */
  async onProjectEvent(
    projectId: string,
    event: SystemEvent,
    opts: { discipline?: string; eventId?: string } = {},
  ): Promise<void> {
    const params = opts.discipline ? { discipline: opts.discipline } : {};
    try {
      await this.chat.postSystemMessage(projectId, event, params, opts.eventId);
    } catch (e) {
      this.logger.error(
        `System message "${event}" for project ${projectId} failed: ${e instanceof Error ? e.message : 'unknown'}`,
      );
    }
    await this.notifyProjectChanged(projectId);
  }

  /**
   * Emits `project:updated` to every audience room of the project and removes doers who are
   * no longer on it from its rooms. Never throws.
   */
  async notifyProjectChanged(projectId: string): Promise<void> {
    try {
      const project = await this.access.loadProject(projectId);
      const payload: ProjectUpdatedEvent = {
        projectId: project.id,
        projectCode: project.projectCode,
        status: project.status.toLowerCase(),
        readOnly: READ_ONLY_STATUSES.includes(project.status),
      };
      for (const channel of [ChatChannel.CLIENT, ChatChannel.INTERNAL]) {
        for (const audience of audiencesForChannel(channel)) {
          this.realtime.emit(
            ChatRooms.project(project.id, channel, audience),
            ChatEvents.projectUpdated,
            payload,
          );
        }
      }

      const removed = await this.prisma.projectDoer.findMany({
        where: { projectId: project.id, status: ProjectDoerStatus.REMOVED },
        select: { doerId: true },
      });
      const doerRooms = [ChatChannel.CLIENT, ChatChannel.INTERNAL].map((c) =>
        ChatRooms.project(project.id, c, 'doer'),
      );
      for (const { doerId } of removed) {
        this.realtime.leaveRooms(ChatRooms.user(doerId), doerRooms);
        this.realtime.emit(ChatRooms.user(doerId), ChatEvents.accessRevoked, {
          projectId: project.id,
        });
      }
    } catch (e) {
      this.logger.error(
        `project:updated for ${projectId} failed: ${e instanceof Error ? e.message : 'unknown'}`,
      );
    }
  }
}
