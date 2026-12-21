/**
 * Demo data for local testing of all three apps (client app, Dolancer, staff portal).
 *
 * Creates or refreshes:
 * - the supervisor display profiles (prisma/seed.ts)
 * - one sign-in account per role and three projects at different stages (prisma/seed-chat.ts)
 * - a believable chat history in both threads of each project, and read markers so each
 *   account starts with some unread messages
 *
 * Usage:
 *   npm run seed:demo -- --dry-run   # does everything inside a transaction, prints it, rolls back
 *   npm run seed:demo                # writes it
 *   npm run seed:demo -- --reset     # first clears every message, chat file and read marker
 *                                    # on the three demo projects (combine with --dry-run)
 *
 * Accounts sign in with an email code. Passwords are not set or changed here. Locally,
 * AUTH_DEV_STATIC_OTP=123123 makes every code 123123.
 *
 * Idempotent: demo messages carry a `demo-` client id (or a `demo:` system event id) and are
 * replaced on every run. Other messages on these projects (e.g. from manual testing) are kept
 * unless --reset is given.
 * Refuses to run when NODE_ENV=production.
 */
import {
  AttachmentKind,
  ChatChannel,
  MessageSenderRole,
  MessageState,
  Prisma,
  PrismaClient,
} from '@prisma/client';
import { SYSTEM_MESSAGE_TEMPLATES, SystemEvent } from '../src/modules/chat/chat.constants';
import { ChatFixtureRole, ChatFixtures, seedChatFixtures } from './seed-chat';
import { seedSupervisors } from './seed';

type Db = Prisma.TransactionClient;
type ProjectKey = keyof ChatFixtures['projects'];
type Speaker = ChatFixtureRole | 'system';

interface Line {
  ch: ChatChannel;
  from: Speaker;
  /** Minutes before the seed runs; sets created-at and thread order */
  ago: number;
  body?: string;
  event?: SystemEvent;
  discipline?: string;
}

interface Read {
  who: ChatFixtureRole;
  ch: ChatChannel;
  /** The reader has read everything up to this many minutes ago (0 = everything) */
  through: number;
}

const { CLIENT, INTERNAL } = ChatChannel;
const HOUR = 60;
const DAY = 24 * HOUR;

const DISCIPLINE: Partial<Record<ChatFixtureRole, string>> = {
  doerDesign: 'Design',
  doerWriting: 'Writing',
};

const SENDER_ROLE: Record<Speaker, MessageSenderRole> = {
  client: MessageSenderRole.CLIENT,
  supervisor: MessageSenderRole.COORDINATOR,
  qqd: MessageSenderRole.COORDINATOR,
  support: MessageSenderRole.SUPPORT,
  admin: MessageSenderRole.SUPPORT,
  doerDesign: MessageSenderRole.EXPERT,
  doerWriting: MessageSenderRole.EXPERT,
  system: MessageSenderRole.SYSTEM,
};

const sys = (ago: number, event: SystemEvent, discipline?: string): Line => ({
  ch: CLIENT,
  from: 'system',
  ago,
  event,
  discipline,
});

export const DEMO_CHATS: Record<ProjectKey, { lines: Line[]; reads: Read[] }> = {
  // In progress: the supervisor coordinates, a design and a writing expert work on it.
  active: {
    lines: [
      sys(3 * DAY, 'task_submitted'),
      sys(3 * DAY - 2 * HOUR, 'quote_sent'),
      sys(3 * DAY - 5 * HOUR, 'payment_confirmed'),
      sys(3 * DAY - 6 * HOUR, 'expert_assigned', 'Design'),
      sys(3 * DAY - 6 * HOUR + 5, 'additional_expert_assigned', 'Writing'),
      {
        ch: CLIENT,
        from: 'supervisor',
        ago: 3 * DAY - 6 * HOUR + 10,
        body: "Hi! I'm coordinating your bakery brand project. Our design and writing experts are now on board.",
      },
      {
        ch: CLIENT,
        from: 'client',
        ago: 2 * DAY + 14 * HOUR,
        body: "Great, thanks. We'd like a warm, hand-made feel. Our colours are cream and deep brown.",
      },
      {
        ch: CLIENT,
        from: 'doerDesign',
        ago: 2 * DAY + 12 * HOUR,
        body: "Thanks! I'll share three logo directions by Thursday.",
      },
      {
        ch: CLIENT,
        from: 'doerWriting',
        ago: 2 * DAY + 11 * HOUR,
        body: "I'll draft the tagline and the About page copy alongside the logos.",
      },
      {
        ch: CLIENT,
        from: 'client',
        ago: DAY + 2 * HOUR,
        body: 'Sounds good. Can the tagline mention that we bake fresh every morning?',
      },
      {
        ch: CLIENT,
        from: 'doerWriting',
        ago: DAY,
        body: "Yes. Two options: 'Baked fresh at sunrise' and 'Warm from our oven every morning'.",
      },
      {
        ch: CLIENT,
        from: 'doerDesign',
        ago: 2 * HOUR,
        body: 'The first three logo directions are ready for review on the project page.',
      },
      {
        ch: CLIENT,
        from: 'supervisor',
        ago: 90,
        body: 'Please pick a direction by Friday so we stay on schedule.',
      },
      {
        ch: INTERNAL,
        from: 'supervisor',
        ago: 3 * DAY - 6 * HOUR + 15,
        body: 'The brief is in the project files. Design leads on the logo; writing follows the chosen direction.',
      },
      {
        ch: INTERNAL,
        from: 'doerDesign',
        ago: 2 * DAY + 10 * HOUR,
        body: "Got it. Do we have photos of the client's current shop signage?",
      },
      {
        ch: INTERNAL,
        from: 'supervisor',
        ago: 2 * DAY + 8 * HOUR,
        body: 'Uploaded them this morning, check the attachments.',
      },
      {
        ch: INTERNAL,
        from: 'doerWriting',
        ago: 100,
        body: "I'll build the About copy around 'Baked fresh at sunrise' once the client confirms.",
      },
      {
        ch: INTERNAL,
        from: 'doerDesign',
        ago: 60,
        body: 'Direction B holds up better at small sizes, worth suggesting it.',
      },
    ],
    reads: [
      { who: 'client', ch: CLIENT, through: DAY },
      { who: 'supervisor', ch: CLIENT, through: DAY + 2 * HOUR },
      { who: 'supervisor', ch: INTERNAL, through: 2 * DAY + 8 * HOUR },
      { who: 'doerDesign', ch: CLIENT, through: 2 * DAY + 11 * HOUR },
      { who: 'doerDesign', ch: INTERNAL, through: 100 },
      { who: 'doerWriting', ch: CLIENT, through: 0 },
      { who: 'doerWriting', ch: INTERNAL, through: 100 },
    ],
  },

  // Before payment: QQD coordinates and no expert is on the project yet.
  prePayment: {
    lines: [
      sys(5 * HOUR, 'task_submitted'),
      {
        ch: CLIENT,
        from: 'client',
        ago: 5 * HOUR - 5,
        body: 'Hi, we need landing page copy for our new yoga studio, around 600 words.',
      },
      {
        ch: CLIENT,
        from: 'qqd',
        ago: 4 * HOUR,
        body: 'Thanks for the details! Do you have a deadline and a preferred tone?',
      },
      {
        ch: CLIENT,
        from: 'client',
        ago: 30,
        body: 'Ideally within a week. Calm and friendly, not too salesy.',
      },
    ],
    reads: [
      { who: 'client', ch: CLIENT, through: 0 },
      { who: 'qqd', ch: CLIENT, through: 4 * HOUR },
    ],
  },

  // Completed: a full history ending in approval. Everyone has read everything.
  completed: {
    lines: [
      sys(14 * DAY, 'task_submitted'),
      sys(14 * DAY - 3 * HOUR, 'quote_sent'),
      sys(13 * DAY, 'payment_confirmed'),
      sys(13 * DAY - 1 * HOUR, 'expert_assigned', 'Design'),
      {
        ch: CLIENT,
        from: 'supervisor',
        ago: 13 * DAY - 2 * HOUR,
        body: 'Your logo refresh is under way. Expect a first version in a few days.',
      },
      {
        ch: CLIENT,
        from: 'doerDesign',
        ago: 10 * DAY,
        body: 'Here is the refreshed logo with a cleaner wordmark.',
      },
      {
        ch: CLIENT,
        from: 'client',
        ago: 9 * DAY,
        body: 'Love it. Could the icon be a little bolder?',
      },
      sys(9 * DAY - 10, 'revision_requested'),
      {
        ch: CLIENT,
        from: 'doerDesign',
        ago: 8 * DAY,
        body: 'Updated with a heavier stroke. The files are on the project page.',
      },
      sys(8 * DAY - 10, 'delivered'),
      { ch: CLIENT, from: 'client', ago: 7 * DAY, body: 'Perfect, thank you!' },
      sys(7 * DAY - 5, 'approved'),
      {
        ch: INTERNAL,
        from: 'supervisor',
        ago: 13 * DAY - 2 * HOUR + 5,
        body: 'The client wants a modern take on the existing mark. Keep the colours.',
      },
      {
        ch: INTERNAL,
        from: 'doerDesign',
        ago: 8 * DAY + 10,
        body: 'Final files uploaded in SVG and PNG.',
      },
    ],
    reads: [
      { who: 'client', ch: CLIENT, through: 0 },
      { who: 'supervisor', ch: CLIENT, through: 0 },
      { who: 'supervisor', ch: INTERNAL, through: 0 },
      { who: 'doerDesign', ch: CLIENT, through: 0 },
      { who: 'doerDesign', ch: INTERNAL, through: 0 },
      { who: 'doerWriting', ch: CLIENT, through: 0 },
      { who: 'doerWriting', ch: INTERNAL, through: 0 },
    ],
  },
};

export interface DemoSummary {
  fixtures: ChatFixtures;
  /** Demo messages written, and other messages already on the project and kept */
  messages: Record<ProjectKey, { client: number; internal: number; other: number }>;
  /** Unread demo-thread messages per account, per project and thread */
  unread: { who: ChatFixtureRole; project: ProjectKey; ch: ChatChannel; count: number }[];
}

export interface DemoOptions {
  now?: Date;
  /** Clear every message, chat file and read marker on the demo projects first */
  reset?: boolean;
}

/** Writes all demo data through `db` (a transaction in the CLI). */
export async function seedDemo(db: Db, opts: DemoOptions = {}): Promise<DemoSummary> {
  const now = opts.now ?? new Date();
  await seedSupervisors(db);
  const fixtures = await seedChatFixtures(db);
  const at = (ago: number) => new Date(now.getTime() - ago * 60_000);

  const summary: DemoSummary = {
    fixtures,
    messages: {} as DemoSummary['messages'],
    unread: [],
  };

  for (const key of Object.keys(DEMO_CHATS) as ProjectKey[]) {
    const projectId = fixtures.projects[key];
    const { lines, reads } = DEMO_CHATS[key];
    const code = `demo:${key}`;

    if (opts.reset) {
      await db.projectAttachment.deleteMany({ where: { projectId, kind: AttachmentKind.CHAT } });
      await db.message.deleteMany({ where: { projectId } });
      await db.chatRead.deleteMany({ where: { projectId } });
    } else {
      await db.message.deleteMany({
        where: {
          projectId,
          OR: [
            { clientMessageId: { startsWith: 'demo-' } },
            { systemEventId: { startsWith: 'demo:' } },
          ],
        },
      });
    }

    const created: { id: string; ch: ChatChannel; createdAt: Date; senderId: string | null }[] = [];
    for (const [i, line] of lines.entries()) {
      const isSystem = line.from === 'system';
      const senderId = isSystem ? null : fixtures.users[line.from as ChatFixtureRole].id;
      const row = await db.message.create({
        data: {
          projectId,
          channel: line.ch,
          senderRole: SENDER_ROLE[line.from],
          senderId,
          discipline: isSystem ? null : (DISCIPLINE[line.from as ChatFixtureRole] ?? null),
          body: line.body ?? SYSTEM_MESSAGE_TEMPLATES[line.event!]({ discipline: line.discipline }),
          state: MessageState.DELIVERED,
          systemEvent: line.event ?? null,
          systemEventId: isSystem ? `${code}:${i}` : null,
          clientMessageId: isSystem ? null : `demo-${key}-${i}`,
          createdAt: at(line.ago),
        },
        select: { id: true, channel: true, createdAt: true, senderId: true },
      });
      created.push({ id: row.id, ch: row.channel, createdAt: row.createdAt, senderId });
    }

    summary.messages[key] = {
      client: created.filter((m) => m.ch === CLIENT).length,
      internal: created.filter((m) => m.ch === INTERNAL).length,
      other: await db.message.count({
        where: { projectId, id: { notIn: created.map((m) => m.id) } },
      }),
    };

    for (const read of reads) {
      const userId = fixtures.users[read.who].id;
      const cutoff = at(read.through);
      const thread = created
        .filter((m) => m.ch === read.ch)
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
      const last = [...thread].reverse().find((m) => m.createdAt <= cutoff);
      const data = {
        lastReadMessageId: last?.id ?? null,
        lastReadAt: last?.createdAt ?? at(read.through),
      };
      await db.chatRead.upsert({
        where: { userId_projectId_channel: { userId, projectId, channel: read.ch } },
        create: { userId, projectId, channel: read.ch, ...data },
        update: data,
      });
      summary.unread.push({
        who: read.who,
        project: key,
        ch: read.ch,
        count: thread.filter((m) => m.createdAt > data.lastReadAt && m.senderId !== userId).length,
      });
    }
  }

  return summary;
}

class DryRunRollback extends Error {
  constructor(readonly summary: DemoSummary) {
    super('dry run');
  }
}

function report(summary: DemoSummary, dryRun: boolean): void {
  const { users, projects } = summary.fixtures;
  console.log(dryRun ? '\nDRY RUN: nothing was written.\n' : '\nDemo data seeded.\n');
  console.log('Accounts (sign in with an email code; locally AUTH_DEV_STATIC_OTP=123123):');
  console.table(
    Object.entries(users).map(([key, u]) => ({ account: key, email: u.email, role: u.role })),
  );
  console.log('Projects and demo messages:');
  console.table(
    (Object.keys(projects) as ProjectKey[]).map((k) => ({
      project: k,
      id: projects[k],
      clientThread: summary.messages[k].client,
      doerThread: summary.messages[k].internal,
      otherKept: summary.messages[k].other,
    })),
  );
  if (Object.values(summary.messages).some((m) => m.other > 0)) {
    console.log(
      'Older messages on the demo projects were kept and can add to the unread counts below.\n' +
        "Run with --reset to clear the demo projects' chats first.",
    );
  }
  console.log('Unread demo messages each account starts with:');
  console.table(
    summary.unread
      .filter((u) => u.count > 0)
      .map((u) => ({ account: u.who, project: u.project, thread: u.ch, unread: u.count })),
  );
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('seed-demo refuses to run when NODE_ENV=production');
  }
  const dryRun = process.argv.includes('--dry-run');
  const reset = process.argv.includes('--reset');
  const prisma = new PrismaClient();
  try {
    const summary = await prisma.$transaction(
      async (tx) => {
        const s = await seedDemo(tx, { reset });
        if (dryRun) throw new DryRunRollback(s);
        return s;
      },
      { timeout: 120_000, maxWait: 10_000 },
    );
    report(summary, false);
  } catch (e) {
    if (e instanceof DryRunRollback) {
      report(e.summary, true);
      return;
    }
    throw e;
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
