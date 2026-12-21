import './chat-env';
import { io } from 'socket.io-client';
import { ChatAck, ChatTestApp, createChatTestApp, nextEvent } from './chat-harness';

/** Socket authentication (CH-008). */
describe('Chat socket auth (e2e)', () => {
  let t: ChatTestApp;

  beforeAll(async () => {
    t = await createChatTestApp();
  });

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    await t.resetChat();
  });

  it('a join sent in the same tick as connect succeeds (no 401 race)', async () => {
    const socket = io(`${t.url}/chat`, {
      auth: { token: t.tokenFor('client') },
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
    });
    try {
      // Queued by socket.io-client and flushed the moment the connection opens.
      const ack = (await socket
        .timeout(5000)
        .emitWithAck('chat:join', { projectId: t.fixtures.projects.active })) as ChatAck;
      expect(ack).toMatchObject({ ok: true });
    } finally {
      socket.disconnect();
    }
  });

  it('a token that expires mid-session gets chat:error 401 and is disconnected', async () => {
    const socket = await t.socketFor('client', {
      token: t.tokenFor('client', { expiresInSeconds: 2 }),
    });
    await new Promise((r) => setTimeout(r, 2500));

    const error = nextEvent<{ status: number; message: string }>(socket, 'chat:error');
    const disconnected = nextEvent<string>(socket, 'disconnect');
    const ack = (await socket.emitWithAck('chat:join', {
      projectId: t.fixtures.projects.active,
    })) as ChatAck;

    expect(ack).toMatchObject({ ok: false, error: { status: 401 } });
    expect(await error).toMatchObject({ status: 401, message: 'Session expired' });
    expect(await disconnected).toBeDefined();
  });

  it('an invalid token gets chat:error 401 and is disconnected', async () => {
    const socket = io(`${t.url}/chat`, {
      auth: { token: 'not-a-jwt' },
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
    });
    try {
      const error = nextEvent<{ status: number }>(socket as never, 'chat:error');
      const disconnected = nextEvent(socket as never, 'disconnect');
      expect(await error).toMatchObject({ status: 401 });
      await disconnected;
    } finally {
      socket.disconnect();
    }
  });
});
