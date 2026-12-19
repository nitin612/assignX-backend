import './chat-env';
import request from 'supertest';
import { MessageState } from '@prisma/client';
import { ChatTestApp, createChatTestApp, joinProject, nextEvent } from './chat-harness';
import { ChatLifecycleService } from '../../src/modules/chat/chat-lifecycle.service';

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

  describe('posting rules (CH-007)', () => {
    const send = (
      role: Parameters<ChatTestApp['tokenFor']>[0],
      projectId: string,
      path = 'messages',
    ) =>
      request(t.http)
        .post(`/api/v1/projects/${projectId}/${path}`)
        .set('Authorization', `Bearer ${t.tokenFor(role)}`)
        .send({ body: 'hello' });

    const meta = async (role: Parameters<ChatTestApp['tokenFor']>[0], projectId: string) =>
      (
        await request(t.http)
          .get(`/api/v1/projects/${projectId}/chat`)
          .set('Authorization', `Bearer ${t.tokenFor(role)}`)
          .expect(200)
      ).body;

    it('QQD coordinates before payment, then hands over to the supervisor', async () => {
      await send('qqd', t.fixtures.projects.prePayment).expect(201);
      await send('qqd', t.fixtures.projects.active).expect(403);
      expect((await meta('qqd', t.fixtures.projects.active)).channels.client).toMatchObject({
        canSend: false,
        blockedReason: 'coordinator_handed_over',
      });
      await send('supervisor', t.fixtures.projects.active).expect(201);
    });

    it('QQD and Support read the internal channel but never post there', async () => {
      await send('qqd', t.fixtures.projects.active, 'internal-messages').expect(403);
      await send('support', t.fixtures.projects.active, 'internal-messages').expect(403);
      await request(t.http)
        .get(`/api/v1/projects/${t.fixtures.projects.active}/internal-messages`)
        .set('Authorization', `Bearer ${t.tokenFor('qqd')}`)
        .expect(200);
    });

    it('Support posts in the client thread only while a ticket on the project is open', async () => {
      await send('support', t.fixtures.projects.active).expect(403);
      expect(
        (await meta('support', t.fixtures.projects.active)).channels.client.blockedReason,
      ).toBe('no_open_ticket');

      const ticket = await t.prisma.supportTicket.create({
        data: {
          userId: t.fixtures.users.client.id,
          issueType: 'quality',
          subject: 'Escalation',
          description: 'Chat e2e escalation',
          projectId: t.fixtures.projects.active,
        },
      });
      try {
        const res = await send('support', t.fixtures.projects.active).expect(201);
        expect(res.body.sender.role).toBe('support');
      } finally {
        await t.prisma.supportTicket.delete({ where: { id: ticket.id } });
      }
    });

    it('a closed project reports read_only to every participant', async () => {
      for (const role of ['client', 'supervisor', 'doerDesign'] as const) {
        expect(
          (await meta(role, t.fixtures.projects.completed)).channels.client.blockedReason,
        ).toBe('read_only');
      }
    });
  });

  it('a completed project is read-only (422 on send)', async () => {
    await request(t.http)
      .post(`/api/v1/projects/${t.fixtures.projects.completed}/messages`)
      .set('Authorization', `Bearer ${t.tokenFor('client')}`)
      .send({ body: 'anyone there?' })
      .expect(422);
  });

  describe('lifecycle system messages (CH-002)', () => {
    it('posts one centred line per event id and announces the change live', async () => {
      const lifecycle = t.app.get(ChatLifecycleService);
      const client = await t.socketFor('client');
      await joinProject(client, t.fixtures.projects.active);
      const line = nextEvent(client, 'message:new');
      const updated = nextEvent<{ projectId: string; status: string; readOnly: boolean }>(
        client,
        'project:updated',
      );

      await lifecycle.onProjectEvent(t.fixtures.projects.active, 'expert_assigned', {
        discipline: 'Design',
        eventId: 'e2e:offer-1:accepted',
      });
      await lifecycle.onProjectEvent(t.fixtures.projects.active, 'expert_assigned', {
        discipline: 'Design',
        eventId: 'e2e:offer-1:accepted',
      });

      expect(await line).toMatchObject({
        kind: 'system',
        body: 'A design expert has been allotted to your project',
        sender: { role: 'system', label: null },
      });
      expect(await updated).toEqual({
        projectId: t.fixtures.projects.active,
        projectCode: 'CHAT-ACTIVE',
        status: 'in_progress',
        readOnly: false,
      });

      const history = await request(t.http)
        .get(`/api/v1/projects/${t.fixtures.projects.active}/messages`)
        .set('Authorization', `Bearer ${t.tokenFor('client')}`)
        .expect(200);
      expect(history.body.messages).toHaveLength(1);
    });

    it('a removed doer is dropped from the project rooms', async () => {
      const doer = await t.socketFor('doerWriting');
      expect(await joinProject(doer, t.fixtures.projects.active)).toMatchObject({ ok: true });
      const revoked = nextEvent<{ projectId: string }>(doer, 'chat:access-revoked');

      await t.prisma.projectDoer.update({
        where: {
          projectId_doerId: {
            projectId: t.fixtures.projects.active,
            doerId: t.fixtures.users.doerWriting.id,
          },
        },
        data: { status: 'REMOVED' },
      });
      await t.app.get(ChatLifecycleService).notifyProjectChanged(t.fixtures.projects.active);
      expect(await revoked).toEqual({ projectId: t.fixtures.projects.active });

      const leaked: unknown[] = [];
      doer.on('message:new', (m) => leaked.push(m));
      await request(t.http)
        .post(`/api/v1/projects/${t.fixtures.projects.active}/messages`)
        .set('Authorization', `Bearer ${t.tokenFor('client')}`)
        .send({ body: 'after the removal' })
        .expect(201);
      await new Promise((r) => setTimeout(r, 300));
      expect(leaked).toHaveLength(0);
    });
  });
});
