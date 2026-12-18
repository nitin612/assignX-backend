import { execSync } from 'child_process';
import * as path from 'path';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { AttachmentKind, HeldReason } from '@prisma/client';
import { io, Socket } from 'socket.io-client';
import { AppModule } from '../../src/app.module';
import { SocketIoAdapter } from '../../src/common/adapters/socket-io.adapter';
import { GlobalExceptionFilter } from '../../src/common/filters/global-exception.filter';
import { PrismaService } from '../../src/database/prisma/prisma.service';
import {
  ChatScreeningService,
  ScreeningInput,
  ScreeningVerdict,
} from '../../src/modules/chat/chat-screening.service';
import { SerializedMessage } from '../../src/modules/chat/chat.serializer';
import { ChatFixtureRole, ChatFixtures, seedChatFixtures } from '../../prisma/seed-chat';

type HoldReason = 'contact_details' | 'identity_reveal' | 'screening_unavailable';

/** Stands in for the Claude screening call: allows by default, holds when told to. */
export class ScreeningStub {
  readonly enabled = true;
  readonly calls: ScreeningInput[] = [];
  private queue: HoldReason[] = [];

  /** The next screened message is held with this reason. */
  holdNext(reason: HoldReason): void {
    this.queue.push(reason);
  }

  reset(): void {
    this.queue = [];
    this.calls.length = 0;
  }

  async screen(input: ScreeningInput): Promise<ScreeningVerdict> {
    this.calls.push(input);
    const reason = this.queue.shift();
    if (!reason) return { verdict: 'allow', note: null };
    return {
      verdict: 'hold',
      reason: reason.toUpperCase() as HeldReason,
      note: `stub: ${reason}`,
    };
  }
}

export interface ChatTestApp {
  app: INestApplication;
  /** For supertest */
  http: ReturnType<INestApplication['getHttpServer']>;
  /** Base URL the app listens on, e.g. http://127.0.0.1:53211 */
  url: string;
  prisma: PrismaService;
  fixtures: ChatFixtures;
  screening: ScreeningStub;
  /** A signed access token for a fixture user. Negative `expiresInSeconds` gives an expired token. */
  tokenFor(role: ChatFixtureRole, opts?: { expiresInSeconds?: number }): string;
  /** A connected socket on /chat for a fixture user (closed by resetChat/close). */
  socketFor(role: ChatFixtureRole, opts?: { token?: string }): Promise<Socket>;
  /** Clears chat rows, resets fixtures and the screening stub, and closes open sockets. */
  resetChat(): Promise<void>;
  close(): Promise<void>;
}

let migrated = false;

function migrateTestDatabase(): void {
  if (migrated) return;
  execSync('npx prisma migrate deploy', {
    cwd: path.resolve(__dirname, '../..'),
    env: process.env,
    stdio: 'pipe',
  });
  migrated = true;
}

/** Resolves with the next payload of `event`, or rejects after `timeoutMs`. */
export function nextEvent<T = SerializedMessage>(
  socket: Socket,
  event: string,
  timeoutMs = 3000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for "${event}"`));
    }, timeoutMs);
    const handler = (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    };
    socket.once(event, handler);
  });
}

/**
 * `chat:join` the way the AssignX client does: retry while the gateway still answers 401
 * because it has not finished authenticating the new socket. CH-008 removes that race;
 * its test sends a single join and expects it to succeed.
 */
export async function joinProject(socket: Socket, projectId: string): Promise<ChatAck> {
  let ack: ChatAck = { ok: false };
  for (let attempt = 0; attempt < 10; attempt++) {
    ack = (await socket.emitWithAck('chat:join', { projectId })) as ChatAck;
    if (ack.ok || ack.error?.status !== 401) return ack;
    await new Promise((r) => setTimeout(r, 100));
  }
  return ack;
}

/** The gateway's acknowledgement shape (chat.gateway.ts `Ack`). */
export interface ChatAck<T = unknown> {
  ok: boolean;
  data?: T;
  error?: { status: number; message: string; retryAfter?: number };
}

export async function createChatTestApp(): Promise<ChatTestApp> {
  migrateTestDatabase();

  const screening = new ScreeningStub();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ChatScreeningService)
    .useValue(screening)
    .compile();

  const app = moduleRef.createNestApplication();
  // Mirror src/main.ts so the tests exercise the same pipeline.
  app.setGlobalPrefix('api/v1');
  app.useWebSocketAdapter(new SocketIoAdapter(app, ['http://localhost']));
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );
  app.useGlobalFilters(new GlobalExceptionFilter());
  await app.listen(0, '127.0.0.1');

  const address = app.getHttpServer().address() as { port: number };
  const url = `http://127.0.0.1:${address.port}`;
  const prisma = app.get(PrismaService);
  const jwt = new JwtService({ secret: process.env.JWT_SECRET });
  let fixtures = await seedChatFixtures(prisma);
  const sockets = new Set<Socket>();

  const tokenFor: ChatTestApp['tokenFor'] = (role, opts = {}) => {
    const u = fixtures.users[role];
    const exp = Math.floor(Date.now() / 1000) + (opts.expiresInSeconds ?? 3600);
    return jwt.sign({ sub: u.id, email: u.email, role: u.role, fullName: role, exp });
  };

  const socketFor: ChatTestApp['socketFor'] = (role, opts = {}) =>
    new Promise((resolve, reject) => {
      const socket = io(`${url}/chat`, {
        auth: { token: opts.token ?? tokenFor(role) },
        transports: ['websocket'],
        forceNew: true,
        reconnection: false,
      });
      sockets.add(socket);
      const timer = setTimeout(() => reject(new Error(`socket for ${role} did not connect`)), 5000);
      socket.once('connect', () => {
        clearTimeout(timer);
        resolve(socket);
      });
      socket.once('connect_error', (e) => {
        clearTimeout(timer);
        reject(e);
      });
    });

  const closeSockets = () => {
    sockets.forEach((s) => s.disconnect());
    sockets.clear();
  };

  const resetChat = async () => {
    closeSockets();
    screening.reset();
    const projectIds = Object.values(fixtures.projects);
    await prisma.projectAttachment.deleteMany({
      where: { projectId: { in: projectIds }, kind: AttachmentKind.CHAT },
    });
    await prisma.message.deleteMany({ where: { projectId: { in: projectIds } } });
    // audit_logs is append-only (a DB trigger rejects deletes), so moderation rows stay.
    fixtures = await seedChatFixtures(prisma);
  };

  return {
    app,
    get http() {
      return app.getHttpServer();
    },
    url,
    prisma,
    get fixtures() {
      return fixtures;
    },
    screening,
    tokenFor,
    socketFor,
    resetChat,
    close: async () => {
      closeSockets();
      await app.close();
    },
  };
}
