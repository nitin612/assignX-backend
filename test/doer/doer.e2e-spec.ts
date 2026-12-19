import '../chat/chat-env';
import request from 'supertest';
import { ProjectDoerStatus, ProjectStatus, Role, VerificationStatus } from '@prisma/client';
import { JwtService } from '@nestjs/jwt';
import { ChatFixtureRole } from '../../prisma/seed-chat';
import { ChatTestApp, createChatTestApp } from '../chat/chat-harness';

interface WorkItem {
  id: string;
  projectId: string;
  doerStatus: string;
  projectStatus: string;
  workingLink: string | null;
  workingLinkReady: boolean;
  brief: string | null;
  payoutInrMinor: number;
  supervisor: { firstName: string } | null;
  client: { label: string };
}

/** Doer work API (docs/specs/doer-work.md), against the chat fixtures. */
describe('Doer work API (e2e)', () => {
  let t: ChatTestApp;
  /** The fixture doers' assignment ids, by project. */
  let parts: Record<'design' | 'writing', { active: string; completed: string }>;

  beforeAll(async () => {
    t = await createChatTestApp();
  });

  afterAll(async () => {
    await t?.close();
  });

  beforeEach(async () => {
    await t.resetChat();
    const { users, projects } = t.fixtures;
    const doerIds = [users.doerDesign.id, users.doerWriting.id];
    await t.prisma.projectDoer.updateMany({
      where: { doerId: { in: doerIds } },
      data: { workingLink: null, scopeNote: null },
    });
    await t.prisma.doerProfile.updateMany({
      where: { userId: { in: doerIds } },
      data: {
        fields: [],
        portfolioItems: [],
        verificationStatus: VerificationStatus.UNVERIFIED,
        verifiedAt: null,
        payoutMethod: null,
      },
    });
    const partOf = async (doerId: string, projectId: string) =>
      (
        await t.prisma.projectDoer.findFirstOrThrow({
          where: { doerId, projectId },
          select: { id: true },
        })
      ).id;
    parts = {
      design: {
        active: await partOf(users.doerDesign.id, projects.active),
        completed: await partOf(users.doerDesign.id, projects.completed),
      },
      writing: {
        active: await partOf(users.doerWriting.id, projects.active),
        completed: await partOf(users.doerWriting.id, projects.completed),
      },
    };
  });

  const get = (role: ChatFixtureRole, path: string) =>
    request(t.http)
      .get(`/api/v1/doer/${path}`)
      .set('Authorization', `Bearer ${t.tokenFor(role)}`);

  const list = async (role: ChatFixtureRole, query = '') =>
    (await get(role, `projects${query}`).expect(200)).body as {
      items: WorkItem[];
      nextCursor: string | null;
    };

  describe('permissions', () => {
    it('needs a sign-in', async () => {
      await request(t.http).get('/api/v1/doer/projects').expect(401);
    });

    it.each(['client', 'supervisor', 'qqd', 'admin'] as ChatFixtureRole[])(
      'refuses %s on every endpoint',
      async (role) => {
        for (const path of [
          'projects',
          `projects/${parts.design.active}`,
          'readiness',
          'verification',
          'training',
        ]) {
          await get(role, path).expect(403);
        }
      },
    );

    it('refuses a founder too', async () => {
      const founder = await t.prisma.user.upsert({
        where: { email: 'doer.e2e.founder@assignx.test' },
        create: { email: 'doer.e2e.founder@assignx.test', role: Role.FOUNDER, fullName: 'F' },
        update: {},
        select: { id: true, email: true },
      });
      const token = new JwtService({ secret: process.env.JWT_SECRET }).sign(
        { sub: founder.id, email: founder.email, role: Role.FOUNDER },
        { expiresIn: 3600 },
      );
      await request(t.http)
        .get('/api/v1/doer/projects')
        .set('Authorization', `Bearer ${token}`)
        .expect(403);
    });
  });

  describe('GET /doer/projects', () => {
    it('lists the caller’s live work only, never pre-payment or other doers’ parts', async () => {
      const { items, nextCursor } = await list('doerDesign');
      expect(items.map((i) => i.id)).toEqual([parts.design.active]);
      expect(items[0]).toEqual(
        expect.objectContaining({
          projectId: t.fixtures.projects.active,
          doerStatus: 'not_started',
          projectStatus: 'in_progress',
          payoutInrMinor: 100_000,
          supervisor: { firstName: 'Chat' },
          client: { label: 'Client' },
        }),
      );
      expect(nextCursor).toBeNull();
    });

    it('lists finished and removed parts as closed', async () => {
      expect((await list('doerDesign', '?bucket=closed')).items.map((i) => i.id)).toEqual([
        parts.design.completed,
      ]);

      await t.prisma.projectDoer.update({
        where: { id: parts.design.active },
        data: { status: ProjectDoerStatus.REMOVED },
      });
      expect((await list('doerDesign')).items).toEqual([]);
      const closed = await list('doerDesign', '?bucket=closed');
      expect(closed.items.find((i) => i.id === parts.design.active)?.doerStatus).toBe('removed');
    });

    it('follows the project through review and delivery', async () => {
      for (const [status, doerStatus] of [
        [ProjectStatus.IN_REVIEW, 'submitted'],
        [ProjectStatus.DELIVERED, 'awaiting_client'],
        [ProjectStatus.REVISION_REQUESTED, 'changes_requested'],
      ] as const) {
        await t.prisma.project.update({
          where: { id: t.fixtures.projects.active },
          data: { status },
        });
        expect((await list('doerDesign')).items[0].doerStatus).toBe(doerStatus);
      }
    });

    it('pages with a cursor', async () => {
      const first = await list('doerDesign', '?bucket=closed&limit=1');
      expect(first.items).toHaveLength(1);
      expect(first.nextCursor).toBeNull();

      await t.prisma.project.update({
        where: { id: t.fixtures.projects.active },
        data: { status: ProjectStatus.CANCELLED },
      });
      const page1 = await list('doerDesign', '?bucket=closed&limit=1');
      expect(page1.nextCursor).toBe(page1.items[0].id);
      const page2 = await list('doerDesign', `?bucket=closed&limit=1&cursor=${page1.nextCursor}`);
      expect(page2.items).toHaveLength(1);
      expect(page2.items[0].id).not.toBe(page1.items[0].id);
      expect(page2.nextCursor).toBeNull();
    });

    it('rejects bad queries and someone else’s cursor', async () => {
      await get('doerDesign', 'projects?bucket=offers').expect(400);
      await get('doerDesign', 'projects?limit=0').expect(400);
      await get('doerDesign', 'projects?limit=101').expect(400);
      await get('doerDesign', 'projects?cursor=nope').expect(400);
      await get('doerDesign', `projects?cursor=${parts.writing.active}`).expect(400);
    });
  });

  describe('GET /doer/projects/:id', () => {
    it('returns the caller’s part with its own working link and scope note', async () => {
      await t.prisma.projectDoer.update({
        where: { id: parts.design.active },
        data: { workingLink: 'https://docs.example/design', scopeNote: 'Three logo concepts' },
      });
      await t.prisma.projectDoer.update({
        where: { id: parts.writing.active },
        data: { workingLink: 'https://docs.example/writing' },
      });
      const item = (await get('doerDesign', `projects/${parts.design.active}`).expect(200))
        .body as WorkItem;
      expect(item).toEqual(
        expect.objectContaining({
          id: parts.design.active,
          workingLink: 'https://docs.example/design',
          workingLinkReady: true,
          brief: 'Three logo concepts',
        }),
      );
      expect(JSON.stringify(item)).not.toContain('docs.example/writing');
    });

    it('404s on another doer’s part, an unknown id and a non-uuid', async () => {
      await get('doerDesign', `projects/${parts.writing.active}`).expect(404);
      await get('doerDesign', 'projects/00000000-0000-4000-8000-000000000000').expect(404);
      await get('doerDesign', 'projects/not-a-uuid').expect(404);
    });

    it('404s on a part whose project is not paid for yet', async () => {
      await t.prisma.project.update({
        where: { id: t.fixtures.projects.active },
        data: { status: ProjectStatus.AWAITING_PAYMENT },
      });
      await get('doerDesign', `projects/${parts.design.active}`).expect(404);
    });

    it('404s on an offer that was never accepted', async () => {
      await t.prisma.projectDoer.update({
        where: { id: parts.design.active },
        data: { status: ProjectDoerStatus.OFFERED },
      });
      await get('doerDesign', `projects/${parts.design.active}`).expect(404);
    });
  });

  it('never leaks client identity or client-written text (BR-001)', async () => {
    const project = await t.prisma.project.findUniqueOrThrow({
      where: { id: t.fixtures.projects.active },
      select: { title: true, outcomeDescription: true },
    });
    const client = t.fixtures.users.client;
    const bodies = [
      (await get('doerDesign', 'projects').expect(200)).text,
      (await get('doerDesign', 'projects?bucket=closed').expect(200)).text,
      (await get('doerDesign', `projects/${parts.design.active}`).expect(200)).text,
    ];
    for (const body of bodies) {
      for (const secret of [
        project.title,
        project.outcomeDescription,
        client.id,
        client.email,
        'Chat Client',
      ]) {
        expect(body).not.toContain(secret);
      }
      expect(body).not.toMatch(
        /"(title|outcomeDescription|clientId|doerId|budget\w*|quote\w*|margin\w*)"/,
      );
    }
  });

  describe('GET /doer/readiness', () => {
    it('gives a new doer a working checklist', async () => {
      const body = (await get('doerDesign', 'readiness').expect(200)).body;
      expect(body).toEqual({
        prompt: 'Want to start earning? Get verified.',
        eligibleForOffers: false,
        items: [
          { key: 'profile', label: 'Complete your profile', done: false },
          { key: 'portfolio', label: 'Add a portfolio item', done: false },
          { key: 'verification', label: 'Verify your identity', done: false, state: 'UNVERIFIED' },
          { key: 'payout', label: 'Add payout details', done: false },
        ],
        done: 0,
        total: 4,
        training: { recommendedModules: 0, completed: 0, gating: false },
      });
    });

    it('reports a verified doer as eligible', async () => {
      await t.prisma.doerProfile.update({
        where: { userId: t.fixtures.users.doerDesign.id },
        data: {
          fields: ['design'],
          portfolioItems: [{ title: 'Logo', url: 'https://example.com' }],
          verificationStatus: VerificationStatus.VERIFIED,
          verifiedAt: new Date(),
          payoutMethod: 'UPI',
        },
      });
      const body = (await get('doerDesign', 'readiness').expect(200)).body;
      expect(body.done).toBe(4);
      expect(body.eligibleForOffers).toBe(true);
    });
  });

  describe('GET /doer/verification', () => {
    it('returns the caller’s verification state', async () => {
      await t.prisma.doerProfile.update({
        where: { userId: t.fixtures.users.doerDesign.id },
        data: { verificationStatus: VerificationStatus.SUBMITTED },
      });
      expect((await get('doerDesign', 'verification').expect(200)).body).toEqual({
        status: 'SUBMITTED',
        rejectedReason: null,
        submittedAt: null,
        verifiedAt: null,
        documents: [],
        panLast4: null,
        payoutMethodOnFile: false,
      });
      expect((await get('doerWriting', 'verification').expect(200)).body.status).toBe('UNVERIFIED');
    });
  });

  it('GET /doer/training returns an empty list', async () => {
    expect((await get('doerDesign', 'training').expect(200)).body).toEqual({ items: [] });
  });
});
