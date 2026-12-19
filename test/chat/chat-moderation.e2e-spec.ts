import './chat-env';
import request from 'supertest';
import { ChatFixtureRole } from '../../prisma/seed-chat';
import { ChatSlaService } from '../../src/modules/chat/chat-sla.service';
import { ChatTestApp, createChatTestApp, nextEvent } from './chat-harness';

/** Moderation queue stats, bulk moderation and the hold SLA (CH-003, PRD §13.4). */
describe('Chat moderation (e2e)', () => {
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

  /** Sends a message from `role` that screening holds; returns its id. */
  const hold = async (
    role: ChatFixtureRole = 'client',
    reason: 'contact_details' | 'identity_reveal' = 'contact_details',
  ): Promise<string> => {
    t.screening.holdNext(reason);
    const res = await request(t.http)
      .post(`/api/v1/projects/${t.fixtures.projects.active}/messages`)
      .set('Authorization', `Bearer ${t.tokenFor(role)}`)
      .send({ body: `held from ${role}` })
      .expect(201);
    return res.body.id as string;
  };

  const ageMinutes = (id: string, minutes: number) =>
    t.prisma.message.update({
      where: { id },
      data: { createdAt: new Date(Date.now() - minutes * 60_000) },
    });

  const stats = async (role: ChatFixtureRole) =>
    (
      await request(t.http)
        .get('/api/v1/portal/messages/held/stats')
        .set('Authorization', `Bearer ${t.tokenFor(role)}`)
        .expect(200)
    ).body;

  it('reports queue size, oldest wait, overdue count and reasons', async () => {
    expect(await stats('supervisor')).toEqual({
      count: 0,
      oldestAgeSeconds: null,
      overdueCount: 0,
      byReason: { contact_details: 0, identity_reveal: 0, screening_unavailable: 0 },
    });

    const old = await hold('client', 'contact_details');
    await hold('doerDesign', 'identity_reveal');
    await ageMinutes(old, 20);

    const s = await stats('supervisor');
    expect(s).toMatchObject({
      count: 2,
      overdueCount: 1,
      byReason: { contact_details: 1, identity_reveal: 1, screening_unavailable: 0 },
    });
    expect(s.oldestAgeSeconds).toBeGreaterThanOrEqual(20 * 60 - 5);

    await request(t.http)
      .get('/api/v1/portal/messages/held/stats')
      .set('Authorization', `Bearer ${t.tokenFor('client')}`)
      .expect(403);
  });

  it('bulk-moderates up to 50 messages and reports each result', async () => {
    const a = await hold();
    const b = await hold();
    const unknown = '00000000-0000-4000-8000-000000000000';

    const res = await request(t.http)
      .post('/api/v1/portal/messages/moderate')
      .set('Authorization', `Bearer ${t.tokenFor('supervisor')}`)
      .send({ ids: [a, b, a, unknown], action: 'remove', note: 'contact details' })
      .expect(200);

    expect(res.body.results).toEqual([
      { id: a, ok: true },
      { id: b, ok: true },
      { id: a, ok: false, error: { status: 409, message: 'Message is not awaiting moderation' } },
      { id: unknown, ok: false, error: { status: 404, message: 'Message not found' } },
    ]);
    expect((await stats('supervisor')).count).toBe(0);

    await request(t.http)
      .post('/api/v1/portal/messages/moderate')
      .set('Authorization', `Bearer ${t.tokenFor('supervisor')}`)
      .send({ ids: Array.from({ length: 51 }, () => a), action: 'approve' })
      .expect(400);
  });

  it('alerts the supervisor at 15 minutes and escalates to QQD at 30, once each', async () => {
    const id = await hold();
    const sla = t.app.get(ChatSlaService);
    const supervisorSocket = await t.socketFor('supervisor');
    const qqdSocket = await t.socketFor('qqd');

    await ageMinutes(id, 16);
    const toSupervisor = nextEvent<{ count: number; level: string }>(
      supervisorSocket,
      'moderation:overdue',
    );
    expect(await sla.runOnce()).toEqual({ notified: 1, escalated: 0 });
    expect(await toSupervisor).toMatchObject({ level: 'supervisor', count: 1 });
    expect(await sla.runOnce()).toEqual({ notified: 0, escalated: 0 });

    await ageMinutes(id, 31);
    const toQqd = nextEvent<{ count: number; level: string }>(qqdSocket, 'moderation:overdue');
    expect(await sla.runOnce()).toEqual({ notified: 0, escalated: 1 });
    expect(await toQqd).toMatchObject({ level: 'qqd', count: 1 });
    expect(await sla.runOnce()).toEqual({ notified: 0, escalated: 0 });

    const alerts = await t.prisma.notification.findMany({
      where: {
        userId: { in: [t.fixtures.users.supervisor.id, t.fixtures.users.qqd.id] },
        category: 'approvals',
      },
    });
    expect(alerts.map((n) => [n.userId, n.actionRoute]).sort()).toEqual(
      [
        [t.fixtures.users.supervisor.id, '/moderation'],
        [t.fixtures.users.qqd.id, '/moderation'],
      ].sort(),
    );
  });
});
