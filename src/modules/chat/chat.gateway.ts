import { HttpException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import { Role, UserStatus } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { Namespace, Socket } from 'socket.io';
import { PrismaService } from '../../database/prisma/prisma.service';
import { JwtPayload } from '../auth/decorators/current-user.decorator';
import { isSessionActive } from '../auth/utils/session.util';
import { ChatAccessService } from './chat-access.service';
import { ChatRealtimeService, ChatRooms } from './chat-realtime.service';
import { ChatRateLimitException, ChatService } from './chat.service';
import { fromWireChannel } from './chat.types';
import { WsProjectDto, WsSendMessageDto } from './dto/chat.dto';

type Ack<T> = { ok: true; data: T } | { ok: false; error: { status: number; message: string; retryAfter?: number } };

interface ChatSocket extends Socket {
  data: { user?: JwtPayload };
}

/** Roles that receive the platform-wide held-message feed. Supervisors get theirs on their user room. */
const MODERATION_FEED_ROLES: Role[] = [Role.QQD, Role.SUPPORT, Role.ADMIN, Role.FOUNDER];

/**
 * Real-time chat transport (PRD §13.6): Socket.IO, which falls back to HTTP long-polling.
 *
 * Connect:  io(`${origin}/chat`, { auth: { token: accessToken } })
 * Emit:     chat:join {projectId} | chat:leave {projectId} |
 *           chat:send {projectId, channel, body, clientMessageId?, attachmentIds?}  (all acked)
 * Listen:   message:new | message:updated | message:removed | moderation:held | moderation:resolved
 * Clients should upsert by message id on message:new and message:updated.
 */
@WebSocketGateway({ namespace: '/chat' })
export class ChatGateway implements OnGatewayInit, OnGatewayConnection {
  private readonly logger = new Logger(ChatGateway.name);

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly access: ChatAccessService,
    private readonly chat: ChatService,
    private readonly realtime: ChatRealtimeService,
  ) {}

  afterInit(server: Namespace): void {
    this.realtime.attach(server);
    this.logger.log('Chat gateway ready on namespace /chat');
  }

  async handleConnection(client: ChatSocket): Promise<void> {
    try {
      const user = await this.authenticate(client);
      client.data.user = user;
      await client.join(ChatRooms.user(user.sub));
      if (MODERATION_FEED_ROLES.includes(user.role as Role)) {
        await client.join(ChatRooms.moderation);
      }
    } catch {
      client.emit('chat:error', { status: 401, message: 'Unauthorized' });
      client.disconnect(true);
    }
  }

  @SubscribeMessage('chat:join')
  async onJoin(@ConnectedSocket() client: ChatSocket, @MessageBody() payload: unknown) {
    return this.handle(client, async (user) => {
      const dto = await this.parse(WsProjectDto, payload);
      const access = await this.access.resolve(dto.projectId, user);
      await this.leaveProjectRooms(client, access.project.id);
      await client.join(
        access.readable.map((c) => ChatRooms.project(access.project.id, c, access.audience)),
      );
      return this.chat.getChatMeta(user, access.project.id);
    });
  }

  @SubscribeMessage('chat:leave')
  async onLeave(@ConnectedSocket() client: ChatSocket, @MessageBody() payload: unknown) {
    return this.handle(client, async (user) => {
      const dto = await this.parse(WsProjectDto, payload);
      const project = await this.access.loadProject(dto.projectId);
      await this.leaveProjectRooms(client, project.id);
      return { projectId: project.id, userId: user.sub };
    });
  }

  @SubscribeMessage('chat:send')
  async onSend(@ConnectedSocket() client: ChatSocket, @MessageBody() payload: unknown) {
    return this.handle(client, async (user) => {
      const dto = await this.parse(WsSendMessageDto, payload);
      const { projectId, channel, ...message } = dto;
      return this.chat.sendMessage(user, projectId, fromWireChannel(channel), message);
    });
  }

  // ---------------------------------------------------------------------------

  private async authenticate(client: Socket): Promise<JwtPayload> {
    const fromAuth = client.handshake.auth?.token as string | undefined;
    const header = client.handshake.headers.authorization;
    const raw = fromAuth ?? (header?.startsWith('Bearer ') ? header.slice(7) : undefined);
    if (!raw) throw new Error('missing token');
    const token = raw.startsWith('Bearer ') ? raw.slice(7) : raw;

    const secret = this.config.get<string>('JWT_SECRET', 'super-secret-assignx-jwt-key-2026');
    const payload = await this.jwt.verifyAsync<{ sub: string; sid?: string }>(token, { secret });

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: { id: true, email: true, role: true, fullName: true, status: true },
    });
    if (!user || user.status !== UserStatus.ACTIVE) throw new Error('inactive');
    if (!(await isSessionActive(this.prisma, payload))) throw new Error('session signed out');

    return { sub: user.id, email: user.email, role: user.role, fullName: user.fullName ?? '' };
  }

  private async leaveProjectRooms(client: Socket, projectId: string): Promise<void> {
    const prefix = ChatRooms.projectPrefix(projectId);
    await Promise.all(
      [...client.rooms].filter((r) => r.startsWith(prefix)).map((r) => client.leave(r)),
    );
  }

  private async parse<T extends object>(cls: new () => T, payload: unknown): Promise<T> {
    const instance = plainToInstance(cls, payload ?? {});
    const errors = await validate(instance, { whitelist: true, forbidNonWhitelisted: true });
    if (errors.length) {
      const message = errors
        .flatMap((e) => Object.values(e.constraints ?? {}))
        .join('; ');
      throw new HttpException(message || 'Invalid payload', 400);
    }
    return instance;
  }

  /** Runs a handler and converts the outcome into an ack object; never leaks internals. */
  private async handle<T>(
    client: ChatSocket,
    fn: (user: JwtPayload) => Promise<T>,
  ): Promise<Ack<T>> {
    const user = client.data.user;
    if (!user) return { ok: false, error: { status: 401, message: 'Unauthorized' } };
    try {
      return { ok: true, data: await fn(user) };
    } catch (e) {
      if (e instanceof ChatRateLimitException) {
        return {
          ok: false,
          error: { status: 429, message: 'Too many messages', retryAfter: e.retryAfterSeconds },
        };
      }
      if (e instanceof HttpException) {
        const res = e.getResponse();
        const message =
          typeof res === 'object' && res && 'message' in res
            ? String((res as { message: unknown }).message)
            : e.message;
        return { ok: false, error: { status: e.getStatus(), message } };
      }
      this.logger.error(`Socket handler failed: ${e instanceof Error ? e.message : 'unknown'}`);
      return { ok: false, error: { status: 500, message: 'An unexpected error occurred' } };
    }
  }
}
