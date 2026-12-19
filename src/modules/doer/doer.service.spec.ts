import {
  BadRequestException,
  ExecutionContext,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  DoerPayoutStatus,
  PayoutMethod,
  ProjectDoerStatus,
  ProjectStatus,
  Role,
  UserStatus,
  VerificationStatus,
  WorkCategory,
} from '@prisma/client';
import { DoerOnlyGuard } from './doer.controller';
import { DoerService } from './doer.service';

const DOER = '11111111-1111-4111-8111-111111111111';
const PART = '22222222-2222-4222-8222-222222222222';

const partRow = (id: string) => ({
  id,
  projectId: 'p-1',
  discipline: 'Design',
  payoutAmountInr: 100_000,
  scopeNote: null,
  workingLink: null,
  status: ProjectDoerStatus.ACCEPTED,
  payoutStatus: DoerPayoutStatus.PENDING,
  createdAt: new Date('2026-12-01T10:00:00Z'),
  updatedAt: new Date('2026-12-01T10:00:00Z'),
  project: {
    projectCode: 'AX-1',
    category: WorkCategory.GRAPHIC_DESIGN,
    status: ProjectStatus.IN_PROGRESS,
    deadlineDate: null,
    updatedAt: new Date('2026-12-01T10:00:00Z'),
    supervisor: null,
  },
});

describe('DoerService', () => {
  let prisma: {
    projectDoer: { findMany: jest.Mock; findFirst: jest.Mock; count: jest.Mock };
    user: { findUnique: jest.Mock };
    doerProfile: { findUnique: jest.Mock };
    doerPayoutAccount: { count: jest.Mock };
  };
  let service: DoerService;

  beforeEach(() => {
    prisma = {
      projectDoer: { findMany: jest.fn(), findFirst: jest.fn(), count: jest.fn() },
      user: { findUnique: jest.fn().mockResolvedValue({ status: UserStatus.ACTIVE }) },
      doerProfile: { findUnique: jest.fn().mockResolvedValue(null) },
      doerPayoutAccount: { count: jest.fn().mockResolvedValue(0) },
    };
    service = new DoerService(prisma as never);
  });

  describe('listProjects', () => {
    it('scopes to the caller and the active bucket by default', async () => {
      prisma.projectDoer.findMany.mockResolvedValue([partRow('a')]);
      const res = await service.listProjects(DOER, {});
      const args = prisma.projectDoer.findMany.mock.calls[0][0];
      expect(args.where.AND[0]).toEqual({ doerId: DOER });
      expect(args.where.AND[1].status).toBe(ProjectDoerStatus.ACCEPTED);
      expect(args.take).toBe(51);
      expect(res).toEqual({ items: [expect.objectContaining({ id: 'a' })], nextCursor: null });
    });

    it('returns a cursor when there is another page', async () => {
      prisma.projectDoer.findMany.mockResolvedValue([partRow('a'), partRow('b'), partRow('c')]);
      const res = await service.listProjects(DOER, { bucket: 'closed', limit: 2 });
      expect(res.items.map((i) => i.id)).toEqual(['a', 'b']);
      expect(res.nextCursor).toBe('b');
      expect(prisma.projectDoer.findMany.mock.calls[0][0].where.AND[1].OR).toHaveLength(2);
    });

    it('rejects a cursor that is not one of the caller’s rows in this bucket', async () => {
      prisma.projectDoer.count.mockResolvedValue(0);
      await expect(service.listProjects(DOER, { cursor: PART })).rejects.toThrow(
        BadRequestException,
      );
      expect(prisma.projectDoer.findMany).not.toHaveBeenCalled();
    });

    it('pages after a known cursor', async () => {
      prisma.projectDoer.count.mockResolvedValue(1);
      prisma.projectDoer.findMany.mockResolvedValue([]);
      await service.listProjects(DOER, { cursor: PART });
      expect(prisma.projectDoer.findMany.mock.calls[0][0]).toEqual(
        expect.objectContaining({ cursor: { id: PART }, skip: 1 }),
      );
    });
  });

  describe('getProject', () => {
    it('404s on an id that is not a uuid without querying', async () => {
      await expect(service.getProject(DOER, 'nope')).rejects.toThrow(NotFoundException);
      expect(prisma.projectDoer.findFirst).not.toHaveBeenCalled();
    });

    it('404s when the part is not the caller’s', async () => {
      prisma.projectDoer.findFirst.mockResolvedValue(null);
      await expect(service.getProject(DOER, PART)).rejects.toThrow(NotFoundException);
      expect(prisma.projectDoer.findFirst.mock.calls[0][0].where).toEqual(
        expect.objectContaining({ id: PART, doerId: DOER }),
      );
    });

    it('returns the caller’s part', async () => {
      prisma.projectDoer.findFirst.mockResolvedValue(partRow(PART));
      await expect(service.getProject(DOER, PART)).resolves.toEqual(
        expect.objectContaining({ id: PART, doerStatus: 'not_started' }),
      );
    });
  });

  describe('getReadiness', () => {
    it('gives a new doer with no profile a working checklist', async () => {
      const r = await service.getReadiness(DOER);
      expect(r.items.map((i) => [i.key, i.done])).toEqual([
        ['profile', false],
        ['portfolio', false],
        ['verification', false],
        ['payout', false],
      ]);
      expect(r.items[2].state).toBe(VerificationStatus.UNVERIFIED);
      expect(r).toEqual(
        expect.objectContaining({
          done: 0,
          total: 4,
          eligibleForOffers: false,
          prompt: 'Want to start earning? Get verified.',
          training: { recommendedModules: 0, completed: 0, gating: false },
        }),
      );
    });

    it('counts done items and allows offers when verified and active', async () => {
      prisma.doerProfile.findUnique.mockResolvedValue({
        fields: ['design'],
        portfolioItems: [{ url: 'x' }],
        verificationStatus: VerificationStatus.VERIFIED,
        verifiedAt: new Date(),
        payoutMethod: null,
      });
      prisma.doerPayoutAccount.count.mockResolvedValue(1);
      const r = await service.getReadiness(DOER);
      expect(r.done).toBe(4);
      expect(r.eligibleForOffers).toBe(true);
      expect(r.prompt).toBe("You're ready for offers.");
    });

    it('never allows offers to a suspended account', async () => {
      prisma.user.findUnique.mockResolvedValue({ status: UserStatus.SUSPENDED });
      prisma.doerProfile.findUnique.mockResolvedValue({
        fields: [],
        portfolioItems: [],
        verificationStatus: VerificationStatus.VERIFIED,
        verifiedAt: new Date(),
        payoutMethod: null,
      });
      expect((await service.getReadiness(DOER)).eligibleForOffers).toBe(false);
    });

    it('says the details are being checked while submitted', async () => {
      prisma.doerProfile.findUnique.mockResolvedValue({
        fields: [],
        portfolioItems: [],
        verificationStatus: VerificationStatus.SUBMITTED,
        verifiedAt: null,
        payoutMethod: PayoutMethod.UPI,
      });
      const r = await service.getReadiness(DOER);
      expect(r.prompt).toBe("We're checking your details.");
      expect(r.items[3].done).toBe(true);
    });
  });

  describe('getVerification', () => {
    it('reports the profile status and never document urls', async () => {
      const verifiedAt = new Date('2026-12-05T00:00:00Z');
      prisma.doerProfile.findUnique.mockResolvedValue({
        fields: [],
        portfolioItems: [],
        verificationStatus: VerificationStatus.VERIFIED,
        verifiedAt,
        payoutMethod: null,
      });
      expect(await service.getVerification(DOER)).toEqual({
        status: VerificationStatus.VERIFIED,
        rejectedReason: null,
        submittedAt: null,
        verifiedAt: verifiedAt.toISOString(),
        documents: [],
        panLast4: null,
        payoutMethodOnFile: false,
      });
      expect(prisma.doerPayoutAccount.count.mock.calls[0][0].where.doerId).toBe(DOER);
    });
  });
});

describe('DoerOnlyGuard', () => {
  const ctx = (role?: string) =>
    ({
      switchToHttp: () => ({ getRequest: () => ({ user: role ? { role } : undefined }) }),
    }) as unknown as ExecutionContext;

  it('lets doers in', () => {
    expect(new DoerOnlyGuard().canActivate(ctx(Role.DOER))).toBe(true);
  });

  it.each([Role.CLIENT, Role.SUPERVISOR, Role.ADMIN, Role.FOUNDER, undefined])(
    'refuses %s',
    (role) => {
      expect(() => new DoerOnlyGuard().canActivate(ctx(role))).toThrow(ForbiddenException);
    },
  );
});
