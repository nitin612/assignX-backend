import './chat-env';
import request from 'supertest';
import { ChatFixtureRole } from '../../prisma/seed-chat';
import { ChatLifecycleService } from '../../src/modules/chat/chat-lifecycle.service';
import { ChatTestApp, createChatTestApp, nextEvent } from './chat-harness';

interface InboxItem {
  projectId: string;
  projectCode: string;
  title: string | null;
  category: string;
  status: string;
  channel: 'client' | 'internal';
  workId?: string;
  last: {
    id: string;
    kind: string;
    senderLabel: string | null;
    preview: string;
    createdAt: string;
  } | null;
  unreadCount: number;
  updatedAt: string;
}

/** Chat inbox and unread state (CH-004). */
describe('Chat inbox (e2e)', () => {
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

  const inbox = async (role: ChatFixtureRole) =>
    (
      await request(t.http)
        .get('/api/v1/chat/inbox')
        .set('Authorization', `Bearer ${t.tokenFor(role)}`)
        .expect(200)
    ).body as { items: InboxItem[]; totalUnread: number };

  const item = (items: InboxItem[], projectId: string, channel: 'client' | 'internal') =>
    items.find((i) => i.projectId === projectId && i.channel === channel);

  const send = (role: ChatFixtureRole, body: string, path = 'messages') =>
    request(t.http)
      .post(`/api/v1/projects/${t.fixtures.projects.active}/${path}`)
      .set('Authorization', `Bearer ${t.tokenFor(role)}`)
      .send({ body })
      .expect(201);

  it('lists one row per readable channel and never shows the client the internal channel', async () => {
    const client = await inbox('client');
    expect(client.items.map((i) => i.channel)).not.toContain('internal');
    expect(item(client.items, t.fixtures.projects.active, 'client')).toBeDefined();
    expect(item(client.items, t.fixtures.projects.prePayment, 'client')).toBeDefined();

    const doer = await inbox('doerDesign');
    expect(item(doer.items, t.fixtures.projects.active, 'client')).toBeDefined();
    expect(item(doer.items, t.fixtures.projects.active, 'internal')).toBeDefined();
    // Not on the pre-payment project, and never told the client-written title.
    expect(doer.items.some((i) => i.projectId === t.fixtures.projects.prePayment)).toBe(false);
    expect(doer.items.every((i) => i.title === null)).toBe(true);
    // Each doer row carries the doer's own assignment id, for the task page link.
    const part = await t.prisma.projectDoer.findFirstOrThrow({
      where: { projectId: t.fixtures.projects.active, doerId: t.fixtures.users.doerDesign.id },
    });
    expect(item(doer.items, t.fixtures.projects.active, 'client')!.workId).toBe(part.id);
    expect(item(client.items, t.fixtures.projects.active, 'client')!.workId).toBeUndefined();

    const qqd = await inbox('qqd');
    expect(qqd.items.map((i) => [i.projectId, i.channel])).toEqual([
      [t.fixtures.projects.prePayment, 'client'],
    ]);

    expect((await inbox('admin')).items).toEqual([]);
  });

  it('counts what the viewer can see and has not read: not their own, not held', async () => {
    await send('supervisor', 'Kick-off notes are in');
    await send('client', 'Thanks!');
    t.screening.holdNext('contact_details');
    await send('doerDesign', 'my number is ...');
    await t.app
      .get(ChatLifecycleService)
      .onProjectEvent(t.fixtures.projects.active, 'payment_confirmed', { eventId: 'inbox:pay' });

    const client = item((await inbox('client')).items, t.fixtures.projects.active, 'client')!;
    // Coordinator message + system line; not their own, not the held one.
    expect(client.unreadCount).toBe(2);
    expect(client.last).toMatchObject({ kind: 'system', preview: 'Payment confirmed' });

    const doer = item((await inbox('doerDesign')).items, t.fixtures.projects.active, 'client')!;
    expect(doer.unreadCount).toBe(3); // coordinator, client, system
  });

  it('labels the preview for the audience and truncates it to 120 characters', async () => {
    await send('supervisor', 'x'.repeat(300));
    const client = item((await inbox('client')).items, t.fixtures.projects.active, 'client')!;
    expect(client.last?.senderLabel).toBe('Coordinator');
    expect(client.last?.preview).toHaveLength(120);

    const doer = item((await inbox('doerDesign')).items, t.fixtures.projects.active, 'client')!;
    expect(doer.last?.senderLabel).toBe('Supervisor');
  });

  it('mark-as-read resets the count and syncs the reader’s other devices', async () => {
    const first = await send('supervisor', 'one');
    const second = await send('supervisor', 'two');

    const otherDevice = await t.socketFor('client');
    const synced = nextEvent<{ projectId: string; channel: string; unreadCount: number }>(
      otherDevice,
      'chat:read',
    );

    await request(t.http)
      .post(`/api/v1/projects/${t.fixtures.projects.active}/chat/read`)
      .set('Authorization', `Bearer ${t.tokenFor('client')}`)
      .send({ channel: 'client', lastReadMessageId: first.body.id })
      .expect(204);
    expect(await synced).toEqual({
      projectId: t.fixtures.projects.active,
      channel: 'client',
      unreadCount: 1,
    });

    await request(t.http)
      .post(`/api/v1/projects/${t.fixtures.projects.active}/chat/read`)
      .set('Authorization', `Bearer ${t.tokenFor('client')}`)
      .send({ channel: 'client', lastReadMessageId: second.body.id })
      .expect(204);
    // Reading an older message never moves the marker back.
    await request(t.http)
      .post(`/api/v1/projects/${t.fixtures.projects.active}/chat/read`)
      .set('Authorization', `Bearer ${t.tokenFor('client')}`)
      .send({ channel: 'client', lastReadMessageId: first.body.id })
      .expect(204);

    const after = await inbox('client');
    expect(item(after.items, t.fixtures.projects.active, 'client')!.unreadCount).toBe(0);
    expect(after.totalUnread).toBe(0);

    // Another participant's count is untouched (no read receipts, PRD §3.2).
    expect(
      item((await inbox('doerDesign')).items, t.fixtures.projects.active, 'client')!.unreadCount,
    ).toBe(2);
  });

  it('rejects marking a message from another channel, or a channel the caller cannot read', async () => {
    const internal = await send('supervisor', 'internal note', 'internal-messages');
    await request(t.http)
      .post(`/api/v1/projects/${t.fixtures.projects.active}/chat/read`)
      .set('Authorization', `Bearer ${t.tokenFor('doerDesign')}`)
      .send({ channel: 'client', lastReadMessageId: internal.body.id })
      .expect(400);
    await request(t.http)
      .post(`/api/v1/projects/${t.fixtures.projects.active}/chat/read`)
      .set('Authorization', `Bearer ${t.tokenFor('client')}`)
      .send({ channel: 'internal', lastReadMessageId: internal.body.id })
      .expect(404);
  });
});
