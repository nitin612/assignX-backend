import './chat-env';
import request from 'supertest';
import { MessageState } from '@prisma/client';
import { ChatTestApp, createChatTestApp, joinProject, nextEvent } from './chat-harness';

/**
 * Baseline chat behaviour against a real database and real sockets (CH-006).
 * Later chat tickets add their own cases next to these.
 */
describe('Chat (e2e)', () => {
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

  it('client sends; doer receives message:new labelled Client', async () => {
    const doer = await t.socketFor('doerDesign');
    const join = await joinProject(doer, t.fixtures.projects.active);
    expect(join).toMatchObject({ ok: true });

    const incoming = nextEvent(doer, 'message:new');
    const res = await request(t.http)
      .post(`/api/v1/projects/${t.fixtures.projects.active}/messages`)
      .set('Authorization', `Bearer ${t.tokenFor('client')}`)
      .send({ body: 'Hello team' })
      .expect(201);

    expect(res.body.status).toBe('sent');
    const msg = await incoming;
    expect(msg.body).toBe('Hello team');
    expect(msg.sender).toMatchObject({ role: 'client', label: 'Client', isOwn: false });
    expect(msg.sender.name).toBeUndefined();
  });

  it('a held expert message is invisible to the client (history and socket)', async () => {
    const client = await t.socketFor('client');
    await joinProject(client, t.fixtures.projects.active);
    const leaked: unknown[] = [];
    client.on('message:new', (m) => leaked.push(m));

    t.screening.holdNext('contact_details');
    const res = await request(t.http)
      .post(`/api/v1/projects/${t.fixtures.projects.active}/messages`)
      .set('Authorization', `Bearer ${t.tokenFor('doerDesign')}`)
      .send({ body: 'call me on nine eight seven...' })
      .expect(201);
    expect(res.body.status).toBe('blocked');
    expect(res.body.heldReason).toBe('contact_details');

    const history = await request(t.http)
      .get(`/api/v1/projects/${t.fixtures.projects.active}/messages`)
      .set('Authorization', `Bearer ${t.tokenFor('client')}`)
      .expect(200);
    expect(history.body.messages).toHaveLength(0);

    await new Promise((r) => setTimeout(r, 300));
    expect(leaked).toHaveLength(0);
  });

  it('approving a held message delivers it in its original time order', async () => {
    t.screening.holdNext('contact_details');
    const held = await request(t.http)
      .post(`/api/v1/projects/${t.fixtures.projects.active}/messages`)
      .set('Authorization', `Bearer ${t.tokenFor('doerDesign')}`)
      .send({ body: 'first, from the expert' })
      .expect(201);

    await request(t.http)
      .post(`/api/v1/projects/${t.fixtures.projects.active}/messages`)
      .set('Authorization', `Bearer ${t.tokenFor('client')}`)
      .send({ body: 'second, from the client' })
      .expect(201);

    const client = await t.socketFor('client');
    await joinProject(client, t.fixtures.projects.active);
    const delivered = nextEvent(client, 'message:new');

    await request(t.http)
      .post(`/api/v1/portal/messages/${held.body.id}/moderate`)
      .set('Authorization', `Bearer ${t.tokenFor('supervisor')}`)
      .send({ action: 'approve' })
      .expect(200);

    expect((await delivered).id).toBe(held.body.id);
    const history = await request(t.http)
      .get(`/api/v1/projects/${t.fixtures.projects.active}/messages`)
      .set('Authorization', `Bearer ${t.tokenFor('client')}`)
      .expect(200);
    expect(history.body.messages.map((m: { body: string }) => m.body)).toEqual([
      'first, from the expert',
      'second, from the client',
    ]);
    const stored = await t.prisma.message.findUniqueOrThrow({ where: { id: held.body.id } });
    expect(stored.state).toBe(MessageState.APPROVED);
  });

  it('a completed project is read-only (422 on send)', async () => {
    await request(t.http)
      .post(`/api/v1/projects/${t.fixtures.projects.completed}/messages`)
      .set('Authorization', `Bearer ${t.tokenFor('client')}`)
      .send({ body: 'anyone there?' })
      .expect(422);
  });
});
