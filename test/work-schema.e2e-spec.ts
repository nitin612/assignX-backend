/**
 * AD-11 integration test: proves the work tables against a REAL Postgres.
 * Runs only when TEST_DATABASE_URL points at a disposable database that has had
 * `prisma migrate deploy` applied. Skipped otherwise (CI without a DB stays green).
 * AC5 also creates and drops its own scratch databases on the same server, named after
 * the test database, so the user in TEST_DATABASE_URL must be allowed to create databases.
 */
import { execFileSync } from 'child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { PrismaClient } from '@prisma/client';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

d('work schema (AD-11)', () => {
  let db: PrismaClient;
  let clientId: string;
  const u = () => `t${Date.now()}${Math.floor(Math.random() * 1e6)}`;
  const newClient = async () => (await db.user.create({ data: { email: `${u()}@test.dev` } })).id;
  const newTask = (owner: string) =>
    db.project.create({
      data: {
        projectCode: u(),
        clientId: owner,
        category: 'CONTENT_WRITING',
        title: 'Ten blog posts',
        outcomeDescription: 'I need ten blog posts about home composting for beginners.',
        status: 'AWAITING_QUOTE',
        progress: 0,
      },
    });
  const newUpload = (owner: string, storageKey = `task-uploads/${u()}`) =>
    db.taskUpload.create({
      data: {
        clientId: owner,
        fileName: 'brief.pdf',
        fileType: 'application/pdf',
        sizeBytes: 1024,
        storageKey,
      },
    });

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    clientId = await newClient();
  });
  afterAll(async () => db.$disconnect());

  it('AC1: a task stores every field in rule 9.1', async () => {
    const at = new Date('2026-12-25T10:00:00.123Z');
    const fields = {
      projectCode: `AX-${u()}`,
      title: 'Ten blog posts',
      status: 'CANCELLED' as const,
      taskCategory: 'WRITING_CONTENT' as const,
      outcomeDescription: 'I need ten blog posts about home composting for beginners.',
      categoryAnswers: { writingType: 'Blog or article', tone: 'Conversational' },
      extraNotes: 'British spelling please',
      timing: 'CUSTOM_DATE' as const,
      customDate: new Date('2027-01-15'),
      urgency: 'EXPRESS' as const,
      deadlineAt: new Date('2027-01-16T04:59:59.999Z'),
      clientTimeZone: 'America/New_York',
      termsAcceptedAt: at,
      termsVersion: 'tos-2026-11',
      refundPolicyVersion: 'refund-2026-11',
      cancelledAt: at,
      cancellationReason: 'CLIENT_CANCELLED' as const,
      cancelReason: 'My plans changed',
    };
    const task = await db.project.create({
      data: {
        ...fields,
        clientId,
        category: 'CONTENT_WRITING',
        attachments: {
          create: {
            fileName: 'brief.pdf',
            fileUrl: '',
            fileType: 'application/pdf',
            fileSize: 1024,
            storageKey: `k/${u()}`,
          },
        },
      },
    });

    const read = await db.project.findUniqueOrThrow({
      where: { id: task.id },
      include: { attachments: true },
    });
    expect(read).toMatchObject(fields);
    expect(read.attachments).toHaveLength(1);
    expect(read.createdAt).toBeInstanceOf(Date);
    expect(read.updatedAt).toBeInstanceOf(Date);
  });

  it('AC1: the cancel reason is optional and holds up to 500 characters', async () => {
    const task = await newTask(clientId);
    expect(task.cancelReason).toBeNull();

    // Characters, not bytes: the limit is the same in every language.
    const longest = 'न'.repeat(500);
    const updated = await db.project.update({
      where: { id: task.id },
      data: { cancelReason: longest },
    });
    expect(updated.cancelReason).toBe(longest);

    await expect(
      db.project.update({ where: { id: task.id }, data: { cancelReason: 'x'.repeat(501) } }),
    ).rejects.toThrow();
  });

  it('AC2: a cancelled task stays when its request key and the uploads are cleaned up', async () => {
    const owner = await newClient();
    const task = await newTask(owner);
    await db.project.update({
      where: { id: task.id },
      data: { status: 'CANCELLED', cancelledAt: new Date('2000-01-01T00:00:00Z') },
    });
    await db.taskRequestKey.create({
      data: { clientId: owner, requestKey: u(), projectId: task.id },
    });
    await newUpload(owner);

    await db.taskRequestKey.deleteMany({ where: { clientId: owner } });
    await db.taskUpload.deleteMany({ where: { clientId: owner } });

    const kept = await db.project.findUniqueOrThrow({ where: { id: task.id } });
    expect(kept.status).toBe('CANCELLED');
  });

  it('AC2: nothing in the database deletes or expires a task on its own', async () => {
    // Triggers, rewrite rules and an expiry default are the ways a table could drop rows itself.
    const triggers = await db.$queryRaw<unknown[]>`
      SELECT tgname::text FROM pg_trigger
      WHERE tgrelid = 'projects'::regclass AND NOT tgisinternal`;
    const rules = await db.$queryRaw<unknown[]>`
      SELECT rulename::text FROM pg_rules WHERE tablename = 'projects'`;
    const timeDefaults = await db.$queryRaw<{ column_name: string }[]>`
      SELECT column_name::text FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = 'projects'
        AND column_default IS NOT NULL
        AND (data_type LIKE 'timestamp%' OR data_type = 'date')`;
    // The only delete that reaches a task is a hard delete of the client's own account.
    const cascades = await db.$queryRaw<{ parent: string }[]>`
      SELECT confrelid::regclass::text AS parent FROM pg_constraint
      WHERE conrelid = 'projects'::regclass AND contype = 'f' AND confdeltype = 'c'`;

    expect(triggers).toEqual([]);
    expect(rules).toEqual([]);
    expect(timeDefaults).toEqual([{ column_name: 'created_at' }]);
    expect(cascades).toEqual([{ parent: 'users' }]);
  });

  it('AC3: a client cannot have the same request key twice, but two clients can share one', async () => {
    const other = await newClient();
    const [first, second, others] = await Promise.all([
      newTask(clientId),
      newTask(clientId),
      newTask(other),
    ]);
    const requestKey = u().padEnd(200, 'k');

    const saved = await db.taskRequestKey.create({
      data: { clientId, requestKey, projectId: first.id },
    });
    expect(saved.createdAt).toBeInstanceOf(Date);
    await expect(
      db.taskRequestKey.create({ data: { clientId, requestKey, projectId: second.id } }),
    ).rejects.toMatchObject({ code: 'P2002' });
    await db.taskRequestKey.create({
      data: { clientId: other, requestKey, projectId: others.id },
    });

    const found = await db.taskRequestKey.findUniqueOrThrow({
      where: { clientId_requestKey: { clientId, requestKey } },
    });
    expect(found.projectId).toBe(first.id);
    await expect(
      db.taskRequestKey.create({
        data: { clientId, requestKey: 'k'.repeat(201), projectId: first.id },
      }),
    ).rejects.toThrow();
  });

  it('AC4: two uploads cannot share a storage key', async () => {
    const other = await newClient();
    const upload = await newUpload(clientId);
    expect(upload.attachedAt).toBeNull();
    expect(upload.createdAt).toBeInstanceOf(Date);

    await expect(newUpload(clientId, upload.storageKey)).rejects.toMatchObject({ code: 'P2002' });
    await expect(newUpload(other, upload.storageKey)).rejects.toMatchObject({ code: 'P2002' });
  });

  it('deleting an account deletes its uploads and request keys; deleting a task deletes its keys', async () => {
    const owner = await newClient();
    const [first, second] = await Promise.all([newTask(owner), newTask(owner)]);
    await newUpload(owner);
    await db.taskRequestKey.createMany({
      data: [
        { clientId: owner, requestKey: 'one', projectId: first.id },
        { clientId: owner, requestKey: 'two', projectId: second.id },
      ],
    });

    await db.project.delete({ where: { id: first.id } });
    expect(await db.taskRequestKey.findMany({ where: { clientId: owner } })).toMatchObject([
      { requestKey: 'two' },
    ]);

    await db.user.delete({ where: { id: owner } });
    expect(await db.taskRequestKey.count({ where: { clientId: owner } })).toBe(0);
    expect(await db.taskUpload.count({ where: { clientId: owner } })).toBe(0);
  });

  it('has the indexes for the hourly limit, the daily clean-up and My tasks', async () => {
    const rows = await db.$queryRaw<{ indexdef: string }[]>`
      SELECT indexdef FROM pg_indexes
      WHERE schemaname = current_schema() AND tablename IN ('task_uploads', 'projects')`;
    const defs = rows.map((r) => r.indexdef.replace(/.* ON \S*?(\w+) USING btree /, '$1 '));
    expect(defs).toEqual(
      expect.arrayContaining([
        'task_uploads (client_id, created_at)',
        'task_uploads (attached_at, created_at)',
        'projects (client_id, updated_at)',
      ]),
    );
  });

  describe('AC5: the migration', () => {
    const prismaDir = resolve(__dirname, '../prisma');
    const migrations = readdirSync(join(prismaDir, 'migrations'), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
    const thisOne = migrations.findIndex((name) => name.endsWith('_work_projects'));

    const prisma = (args: string[], target: string, input = '') =>
      execFileSync(process.execPath, [require.resolve('prisma/build/index.js'), ...args], {
        env: { ...process.env, DATABASE_URL: target },
        input,
        stdio: 'pipe',
      });

    /** Runs `prisma migrate deploy` with only the given migrations. Creates a missing database. */
    const deploy = (target: string, names: string[]) => {
      const dir = mkdtempSync(join(tmpdir(), 'work-schema-'));
      try {
        mkdirSync(join(dir, 'migrations'));
        cpSync(join(prismaDir, 'schema.prisma'), join(dir, 'schema.prisma'));
        for (const name of names) {
          cpSync(join(prismaDir, 'migrations', name), join(dir, 'migrations', name), {
            recursive: true,
          });
        }
        prisma(['migrate', 'deploy', '--schema', join(dir, 'schema.prisma')], target);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    };

    /** Gives the test a database name of its own and drops that database afterwards. */
    const withScratch = async (run: (scratch: PrismaClient, target: string) => Promise<void>) => {
      const target = new URL(url as string);
      const name = `${target.pathname.slice(1)}_${u()}`;
      target.pathname = `/${name}`;
      const scratch = new PrismaClient({ datasources: { db: { url: target.href } } });
      try {
        await run(scratch, target.href);
      } finally {
        await scratch.$disconnect();
        prisma(
          ['db', 'execute', '--stdin', '--url', url as string],
          url as string,
          `DROP DATABASE IF EXISTS "${name}"`,
        );
      }
    };

    it('runs on an empty database', async () => {
      await withScratch(async (scratch, target) => {
        deploy(target, migrations);
        expect(await scratch.taskUpload.count()).toBe(0);
        expect(await scratch.taskRequestKey.count()).toBe(0);
      });
    }, 60_000);

    it('runs on a database that has all earlier migrations, and changes no existing task', async () => {
      await withScratch(async (scratch, target) => {
        const read = () =>
          scratch.$queryRaw<{ task: Record<string, unknown> }[]>`
            SELECT to_jsonb(p) AS task FROM projects p`;

        deploy(target, migrations.slice(0, thisOne));
        await scratch.$executeRaw`
          WITH owner AS (
            INSERT INTO users (id, email, updated_at)
            VALUES (gen_random_uuid(), 'old@test.dev', now()) RETURNING id
          )
          INSERT INTO projects
            (id, project_code, client_id, title, category, outcome_description, updated_at)
          SELECT gen_random_uuid(), 'AX-OLD', id, 'Old task', 'CONTENT_WRITING', 'Old', now()
          FROM owner`;
        const [before] = await read();
        expect(before.task).not.toHaveProperty('cancel_reason');

        deploy(target, migrations.slice(0, thisOne + 1));
        expect(await read()).toEqual([{ task: { ...before.task, cancel_reason: null } }]);
        expect(await scratch.taskUpload.count()).toBe(0);
      });
    }, 60_000);
  });
});
