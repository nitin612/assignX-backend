/**
 * Chat fixtures (CH-006): one user per role and three projects at different stages.
 *
 * - Used by the chat e2e harness against the test database.
 * - `npm run seed:chat` runs it against the dev database for manual testing and writes
 *   the generated test passwords to prisma/seed-chat.out.json (git-ignored).
 *
 * Idempotent: users and projects are upserted by email and project code.
 */
import {
  Prisma,
  PrismaClient,
  ProjectDoerStatus,
  ProjectStatus,
  Role,
  UserStatus,
  WorkCategory,
} from '@prisma/client';

export type ChatFixtureRole =
  'client' | 'supervisor' | 'qqd' | 'support' | 'admin' | 'doerDesign' | 'doerWriting';

export interface ChatFixtures {
  users: Record<ChatFixtureRole, { id: string; email: string; role: Role }>;
  projects: { active: string; prePayment: string; completed: string };
}

const USERS: Record<ChatFixtureRole, { email: string; role: Role; fullName: string }> = {
  client: { email: 'chat.client@assignx.test', role: Role.CLIENT, fullName: 'Chat Client' },
  supervisor: {
    email: 'chat.supervisor@assignx.test',
    role: Role.SUPERVISOR,
    fullName: 'Chat Supervisor',
  },
  qqd: { email: 'chat.qqd@assignx.test', role: Role.QQD, fullName: 'Chat QQD' },
  support: { email: 'chat.support@assignx.test', role: Role.SUPPORT, fullName: 'Chat Support' },
  admin: { email: 'chat.admin@assignx.test', role: Role.ADMIN, fullName: 'Chat Admin' },
  doerDesign: {
    email: 'chat.doer.design@assignx.test',
    role: Role.DOER,
    fullName: 'Chat Designer',
  },
  doerWriting: {
    email: 'chat.doer.writing@assignx.test',
    role: Role.DOER,
    fullName: 'Chat Writer',
  },
};

const DOERS: Partial<Record<ChatFixtureRole, { doerCode: string; discipline: string }>> = {
  doerDesign: { doerCode: 'D-1001', discipline: 'Design' },
  doerWriting: { doerCode: 'D-1002', discipline: 'Writing' },
};

const PROJECTS = {
  active: {
    code: 'CHAT-ACTIVE',
    status: ProjectStatus.IN_PROGRESS,
    title: 'Brand identity for a bakery',
  },
  prePayment: {
    code: 'CHAT-PREPAY',
    status: ProjectStatus.AWAITING_QUOTE,
    title: 'Landing page copy',
  },
  completed: { code: 'CHAT-DONE', status: ProjectStatus.COMPLETED, title: 'Logo refresh' },
} as const;

/** Creates or refreshes every fixture. `passwordHashes` is only passed by the CLI. */
export async function seedChatFixtures(
  prisma: Prisma.TransactionClient,
  passwordHashes: Partial<Record<ChatFixtureRole, string>> = {},
): Promise<ChatFixtures> {
  const users = {} as ChatFixtures['users'];
  for (const [key, u] of Object.entries(USERS) as [
    ChatFixtureRole,
    (typeof USERS)[ChatFixtureRole],
  ][]) {
    const data = {
      role: u.role,
      fullName: u.fullName,
      status: UserStatus.ACTIVE,
      ...(passwordHashes[key] ? { passwordHash: passwordHashes[key] } : {}),
    };
    const row = await prisma.user.upsert({
      where: { email: u.email },
      create: { email: u.email, ...data },
      update: data,
      select: { id: true, email: true, role: true },
    });
    users[key] = row;

    const doer = DOERS[key];
    if (doer) {
      await prisma.doerProfile.upsert({
        where: { userId: row.id },
        create: { userId: row.id, doerCode: doer.doerCode },
        update: { doerCode: doer.doerCode },
      });
    }
  }

  const existingSupervisor = await prisma.supervisor.findFirst({
    where: { userId: users.supervisor.id },
    select: { id: true },
  });
  const supervisor =
    existingSupervisor ??
    (await prisma.supervisor.create({
      data: {
        userId: users.supervisor.id,
        name: USERS.supervisor.fullName,
        role: 'Supervisor',
        specialization: 'Design',
      },
      select: { id: true },
    }));

  const projectIds = {} as ChatFixtures['projects'];
  for (const [key, p] of Object.entries(PROJECTS) as [
    keyof typeof PROJECTS,
    (typeof PROJECTS)[keyof typeof PROJECTS],
  ][]) {
    const data = {
      clientId: users.client.id,
      title: p.title,
      category: WorkCategory.GRAPHIC_DESIGN,
      outcomeDescription: `${p.title} (chat fixture)`,
      status: p.status,
      // Pre-payment the coordinator is QQD; the supervisor is assigned at payment.
      supervisorId: key === 'prePayment' ? null : supervisor.id,
    };
    const project = await prisma.project.upsert({
      where: { projectCode: p.code },
      create: { projectCode: p.code, ...data },
      update: data,
      select: { id: true },
    });
    projectIds[key] = project.id;
  }

  // Both doers are accepted on the active and the completed project.
  for (const projectId of [projectIds.active, projectIds.completed]) {
    for (const key of ['doerDesign', 'doerWriting'] as const) {
      const doer = DOERS[key]!;
      const data = {
        discipline: doer.discipline,
        status: ProjectDoerStatus.ACCEPTED,
        acceptedAt: new Date('2026-12-01T10:00:00Z'),
        payoutAmountInr: 100_000,
        offerExpiresAt: new Date('2026-12-02T10:00:00Z'),
      };
      await prisma.projectDoer.upsert({
        where: { projectId_doerId: { projectId, doerId: users[key].id } },
        create: { projectId, doerId: users[key].id, ...data },
        update: data,
      });
    }
  }

  return { users, projects: projectIds };
}

/** CLI: seed the dev database with login-able test users. */
async function main(): Promise<void> {
  const [{ randomBytes }, bcrypt, fs, path] = await Promise.all([
    import('crypto'),
    import('bcryptjs'),
    import('fs'),
    import('path'),
  ]);
  const prisma = new PrismaClient();
  try {
    const passwords = {} as Record<ChatFixtureRole, string>;
    const hashes = {} as Record<ChatFixtureRole, string>;
    for (const key of Object.keys(USERS) as ChatFixtureRole[]) {
      passwords[key] = `Chat-${randomBytes(9).toString('base64url')}`;
      hashes[key] = await bcrypt.hash(passwords[key], 10);
    }
    const fixtures = await seedChatFixtures(prisma, hashes);
    const out = {
      note: 'Test-only users for local chat testing. Regenerated on every run.',
      users: Object.fromEntries(
        (Object.keys(USERS) as ChatFixtureRole[]).map((k) => [
          k,
          { email: fixtures.users[k].email, password: passwords[k], role: fixtures.users[k].role },
        ]),
      ),
      projects: Object.fromEntries(
        Object.entries(fixtures.projects).map(([k, id]) => [
          k,
          { id, code: PROJECTS[k as keyof typeof PROJECTS].code },
        ]),
      ),
    };
    const file = path.resolve(__dirname, 'seed-chat.out.json');
    fs.writeFileSync(file, JSON.stringify(out, null, 2));
    console.log(`Chat fixtures seeded. Logins written to ${file}`);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
