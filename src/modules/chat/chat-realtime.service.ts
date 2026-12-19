import { Injectable, Logger } from '@nestjs/common';
import type { Namespace } from 'socket.io';
import { ChatChannel } from '@prisma/client';
import { ChatAudience, toWireChannel } from './chat.types';

export const ChatRooms = {
  user: (userId: string) => `u:${userId}`,
  project: (projectId: string, channel: ChatChannel, audience: ChatAudience) =>
    `p:${projectId}:${toWireChannel(channel)}:${audience}`,
  projectPrefix: (projectId: string) => `p:${projectId}:`,
  /** QQD, Support, Admin: platform-wide held-message feed */
  moderation: 'moderation',
};

export const ChatEvents = {
  /** A message that the receiving audience may now see (new delivery, or approved after hold) */
  messageNew: 'message:new',
  /** The sender's own message resolved (sent or in review), or staff see a state change */
  messageUpdated: 'message:updated',
  /** The sender's own message was removed by a moderator; fade it out */
  messageRemoved: 'message:removed',
  /** Staff moderation queue: a message was held */
  moderationHeld: 'moderation:held',
  /** Staff moderation queue: a held message was resolved */
  moderationResolved: 'moderation:resolved',
  /** Project status or participation changed: refetch chat meta (read-only, canSend) (CH-002) */
  projectUpdated: 'project:updated',
  /** Sent to a doer removed from a project; their sockets have already left its rooms */
  accessRevoked: 'chat:access-revoked',
  /** To the reader's own devices: their unread count for a channel changed (CH-004) */
  read: 'chat:read',
  /** To a recipient: a chat notification was created or its count changed (CH-010) */
  notificationNew: 'notification:new',
  /** To a moderator: held messages passed the 15- or 30-minute SLA (CH-003) */
  moderationOverdue: 'moderation:overdue',
} as const;

/**
 * Holds the Socket.IO namespace and fans payloads out to rooms. It is kept separate from the gateway
 * so that ChatService can publish without a circular dependency on the gateway.
 * For multiple API instances, attach the Socket.IO Redis adapter so rooms span instances.
 */
@Injectable()
export class ChatRealtimeService {
  private readonly logger = new Logger(ChatRealtimeService.name);
  private server: Namespace | null = null;

  attach(server: Namespace): void {
    this.server = server;
  }

  /** Emit to a room, optionally excluding another room (used to skip the sender's own sockets). */
  emit(room: string | string[], event: string, payload: unknown, exceptRoom?: string): void {
    if (!this.server) {
      this.logger.debug(`Socket server not attached; dropping ${event}`);
      return;
    }
    const target = exceptRoom ? this.server.to(room).except(exceptRoom) : this.server.to(room);
    target.emit(event, payload);
  }

  /** Makes every socket in `fromRoom` (e.g. one user's devices) leave `rooms`. */
  leaveRooms(fromRoom: string, rooms: string[]): void {
    if (!this.server) return;
    this.server.in(fromRoom).socketsLeave(rooms);
  }
}
