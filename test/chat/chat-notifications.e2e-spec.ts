import './chat-env';
import request from 'supertest';
import { ChatFixtureRole } from '../../prisma/seed-chat';
import { ChatLifecycleService } from '../../src/modules/chat/chat-lifecycle.service';
import { ChatTestApp, createChatTestApp, nextEvent } from './chat-harness';

/** In-app chat notifications with 10-minute batching (CH-010, PRD §16.5). */
describe('Chat notifications (e2e)', () => {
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

  const send = (role: ChatFixtureRole, body: string, path = 'messages') =>
    request(t.http)
      .post(`/api/v1/projects/${t.fixtures.projects.active}/${path}`)
      .set('Authorization', `Bearer ${t.tokenFor(role)}`)
      .send({ body })
      .expect(201);

  const notes = (role: ChatFixtureRole) =>
    t.prisma.notification.findMany({
      where: { userId: t.fixtures.users[role].id, category: 'messages' },
      orderBy: { createdAt: 'asc' },
    });

  it('batches consecutive messages into one notification per recipient, never the sender', async () => {
    await send('supervisor', 'one');
    await send('supervisor', 'two');
    await send('supervisor', 'three');

    const client = await notes('client');
    expect(client).toHaveLength(1);
    expect(client[0]).toMatchObject({
      title: 'New message',
      message: '3 new messages',
      projectId: t.fixtures.projects.active,
      projectTitle: 'Brand identity for a bakery',
      actionRoute: `/projects/${t.fixtures.projects.active}`,
      isRead: false,
    });

    const doer = await notes('doerDesign');
    expect(doer).toHaveLength(1);
    const part = await t.prisma.projectDoer.findFirstOrThrow({
      where: { projectId: t.fixtures.projects.active, doerId: t.fixtures.users.doerDesign.id },
    });
    expect(doer[0]).toMatchObject({
      title: 'New message from supervisor',
      message: '3 new messages',
      // A doer never gets the client-written title (BR-001).
      projectTitle: null,
      actionRoute: `/work/${part.id}`,
    });

    expect(await notes('supervisor')).toHaveLength(0);
  });

  it('starts a new notification once the previous one is read', async () => {
    await send('supervisor', 'one');
    await t.prisma.notification.updateMany({
      where: { userId: t.fixtures.users.client.id, category: 'messages' },
      data: { isRead: true },
    });
    await send('supervisor', 'two');
    expect((await notes('client')).map((n) => n.message)).toEqual([
      '1 new message',
      '1 new message',
    ]);
  });

  it('pushes notification:new to the recipient', async () => {
    const socket = await t.socketFor('client');
    const pushed = nextEvent<{ id: string; category: string; projectId: string }>(
      socket,
      'notification:new',
    );
    await send('supervisor', 'hello');
    expect(await pushed).toMatchObject({
      category: 'messages',
      projectId: t.fixtures.projects.active,
    });
  });

  it('a held message notifies nobody until it is approved', async () => {
    t.screening.holdNext('contact_details');
    const held = await send('doerDesign', 'reach me at ...');
    expect(await notes('client')).toHaveLength(0);

    await request(t.http)
      .post(`/api/v1/portal/messages/${held.body.id}/moderate`)
      .set('Authorization', `Bearer ${t.tokenFor('supervisor')}`)
      .send({ action: 'approve' })
      .expect(200);
    expect(await notes('client')).toHaveLength(1);
  });

  it('internal messages never notify the client; system lines notify only the client', async () => {
    await send('supervisor', 'internal brief', 'internal-messages');
    expect(await notes('client')).toHaveLength(0);
    expect(await notes('doerWriting')).toHaveLength(1);

    await t.app
      .get(ChatLifecycleService)
      .onProjectEvent(t.fixtures.projects.active, 'delivered', { eventId: 'notify:delivered' });
    expect(await notes('client')).toHaveLength(1);
    expect(await notes('doerWriting')).toHaveLength(1);
  });
});
