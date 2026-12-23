/**
 * AD-2 integration test: proves the task-drafts tables against a REAL Postgres.
 * Runs only when TEST_DATABASE_URL points at a disposable database that has had
 * `prisma migrate deploy` applied. Skipped otherwise (CI without a DB stays green).
 */
import { createHash } from 'crypto';
import { PrismaClient } from '@prisma/client';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

d('task drafts schema (AD-2)', () => {
  let db: PrismaClient;
  let clientId: string;
  const u = () => `t${Date.now()}${Math.floor(Math.random() * 1e6)}`;
  const keyHash = () => createHash('sha256').update(u()).digest('hex');

  beforeAll(async () => {
    db = new PrismaClient({ datasources: { db: { url } } });
    const user = await db.user.create({ data: { email: `${u()}@test.dev` } });
    clientId = user.id;
  });
  afterAll(async () => db.$disconnect());

  it('AC1: a draft stores every step 1-4 field, the step, files, times and the linked account', async () => {
    const acceptedAt = new Date('2026-12-23T10:00:00Z');
    const draft = await db.taskDraft.create({
      data: {
        keyHash: keyHash(),
        clientId,
        category: 'WRITING_CONTENT',
        description: 'I need ten blog posts about home composting for beginners.',
        answers: { writingType: 'Blog or article', wordCount: '1200', tone: 'Conversational' },
        extraNotes: 'British spelling please',
        timing: 'CUSTOM_DATE',
        customDate: new Date('2027-01-15'),
        urgency: 'EXPRESS',
        termsAcceptedAt: acceptedAt,
        termsVersion: 'tos-2026-11',
        refundPolicyVersion: 'refund-2026-11',
        step: 4,
        files: {
          create: [
            {
              fileName: 'brief.pdf',
              fileType: 'application/pdf',
              sizeBytes: 1024,
              storageKey: `task-drafts/${u()}/brief.pdf`,
            },
          ],
        },
      },
      include: { files: true },
    });

    const read = await db.taskDraft.findUniqueOrThrow({
      where: { id: draft.id },
      include: { files: true },
    });
    expect(read).toMatchObject({
      clientId,
      category: 'WRITING_CONTENT',
      description: 'I need ten blog posts about home composting for beginners.',
      answers: { writingType: 'Blog or article', wordCount: '1200', tone: 'Conversational' },
      extraNotes: 'British spelling please',
      timing: 'CUSTOM_DATE',
      urgency: 'EXPRESS',
      termsAcceptedAt: acceptedAt,
      termsVersion: 'tos-2026-11',
      refundPolicyVersion: 'refund-2026-11',
      step: 4,
      submittedAt: null,
      submittedProjectId: null,
    });
    expect(read.customDate?.toISOString().slice(0, 10)).toBe('2027-01-15');
    expect(read.createdAt).toBeInstanceOf(Date);
    expect(read.lastChangedAt).toBeInstanceOf(Date);
    expect(read.files).toHaveLength(1);
    expect(read.files[0]).toMatchObject({ fileName: 'brief.pdf', sizeBytes: 1024 });
  });

  it('AC1: a guest draft needs no account and starts with the form defaults', async () => {
    const draft = await db.taskDraft.create({ data: { keyHash: keyHash() } });
    expect(draft).toMatchObject({
      clientId: null,
      category: null,
      answers: {},
      timing: 'NO_FIXED_DEADLINE',
      urgency: 'STANDARD',
      step: 1,
    });
  });

  it('AC1: lastChangedAt is not bumped automatically on update (opening is not a change)', async () => {
    const draft = await db.taskDraft.create({ data: { keyHash: keyHash() } });
    await new Promise((r) => setTimeout(r, 20));
    const updated = await db.taskDraft.update({
      where: { id: draft.id },
      data: { step: 2 },
    });
    expect(updated.lastChangedAt.getTime()).toBe(draft.lastChangedAt.getTime());
  });

  it('AC1: the same browser key cannot belong to two drafts', async () => {
    const k = keyHash();
    await db.taskDraft.create({ data: { keyHash: k } });
    await expect(db.taskDraft.create({ data: { keyHash: k } })).rejects.toThrow();
  });

  it('AC2: an account can have only one unfinished draft, but any number of submitted ones', async () => {
    const other = await db.user.create({ data: { email: `${u()}@test.dev` } });
    await db.taskDraft.create({
      data: { clientId: other.id, submittedAt: new Date() },
    });
    await db.taskDraft.create({
      data: { clientId: other.id, submittedAt: new Date() },
    });
    await db.taskDraft.create({ data: { clientId: other.id } });
    await expect(db.taskDraft.create({ data: { clientId: other.id } })).rejects.toThrow();
    // Guests (no account) are not limited by this rule.
    await db.taskDraft.create({ data: { keyHash: keyHash() } });
    await db.taskDraft.create({ data: { keyHash: keyHash() } });
  });

  it('AC3: deleting a draft deletes its file rows', async () => {
    const draft = await db.taskDraft.create({
      data: {
        keyHash: keyHash(),
        files: {
          create: [
            { fileName: 'a.png', fileType: 'image/png', sizeBytes: 1, storageKey: `k/${u()}` },
            { fileName: 'b.png', fileType: 'image/png', sizeBytes: 1, storageKey: `k/${u()}` },
          ],
        },
      },
    });
    await db.taskDraft.delete({ where: { id: draft.id } });
    expect(await db.taskDraftFile.count({ where: { draftId: draft.id } })).toBe(0);
  });

  it('a submitted task keeps the new form fields and needs no budget, phase or milestone', async () => {
    const project = await db.project.create({
      data: {
        projectCode: u(),
        clientId,
        category: 'CONTENT_WRITING',
        title: 'Writing & Content task',
        outcomeDescription: 'I need ten blog posts about home composting for beginners.',
        status: 'AWAITING_QUOTE',
        progress: 0,
        taskCategory: 'WRITING_CONTENT',
        categoryAnswers: { tone: 'Conversational' },
        extraNotes: 'British spelling please',
        timing: 'WITHIN_A_WEEK',
        termsAcceptedAt: new Date(),
        termsVersion: 'tos-2026-11',
        refundPolicyVersion: 'refund-2026-11',
      },
    });
    expect(project).toMatchObject({
      estimatedBudget: null,
      budgetType: null,
      currentPhase: null,
      currentMilestone: null,
      supervisorId: null,
      taskCategory: 'WRITING_CONTENT',
      timing: 'WITHIN_A_WEEK',
    });

    const draft = await db.taskDraft.create({
      data: { clientId, submittedAt: new Date(), submittedProjectId: project.id },
    });
    const file = await db.taskDraftFile.create({
      data: {
        draftId: draft.id,
        fileName: 'x.pdf',
        fileType: 'application/pdf',
        sizeBytes: 1,
        storageKey: `k/${u()}`,
      },
    });
    const attachment = await db.projectAttachment.create({
      data: {
        projectId: project.id,
        fileName: 'x.pdf',
        fileUrl: '',
        fileType: 'application/pdf',
        fileSize: 1,
        storageKey: file.storageKey,
        draftFileId: file.id,
      },
    });

    // A submitted draft can point to only one task.
    await expect(
      db.taskDraft.create({ data: { submittedAt: new Date(), submittedProjectId: project.id } }),
    ).rejects.toThrow();

    // Clean-up removes the draft later; the task and its file row stay.
    await db.taskDraft.delete({ where: { id: draft.id } });
    const kept = await db.projectAttachment.findUniqueOrThrow({ where: { id: attachment.id } });
    expect(kept.draftFileId).toBeNull();
    expect(kept.storageKey).toBe(file.storageKey);
  });
});
