import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PayoutAccountStatus, Prisma, UserStatus, VerificationStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma/prisma.service';
import {
  WORK_ITEM_SELECT,
  WorkBucket,
  WorkItem,
  bucketWhere,
  toWorkItem,
} from './doer-work.mapper';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_LIMIT = 50;

/** Payout accounts that do not count as "on file" (spec 5.1). */
const UNUSABLE_PAYOUT_ACCOUNT: PayoutAccountStatus[] = [
  PayoutAccountStatus.DISABLED,
  PayoutAccountStatus.VALIDATION_FAILED,
];

export interface ReadinessItem {
  key: 'profile' | 'portfolio' | 'verification' | 'payout';
  label: string;
  done: boolean;
  state?: VerificationStatus;
}

export interface Readiness {
  prompt: string;
  eligibleForOffers: boolean;
  items: ReadinessItem[];
  done: number;
  total: number;
  training: { recommendedModules: number; completed: number; gating: boolean };
}

export interface VerificationState {
  status: VerificationStatus;
  rejectedReason: null;
  submittedAt: null;
  verifiedAt: string | null;
  documents: never[];
  panLast4: null;
  payoutMethodOnFile: boolean;
}

/**
 * Read-only doer API (docs/specs/doer-work.md). Every query is scoped to the caller's own
 * user id; the controller only lets DOER accounts in.
 */
@Injectable()
export class DoerService {
  constructor(private readonly prisma: PrismaService) {}

  async listProjects(
    doerId: string,
    query: { bucket?: WorkBucket; limit?: number; cursor?: string },
  ): Promise<{ items: WorkItem[]; nextCursor: string | null }> {
    const bucket = query.bucket ?? 'active';
    const limit = query.limit ?? DEFAULT_LIMIT;
    const where: Prisma.ProjectDoerWhereInput = { AND: [{ doerId }, bucketWhere(bucket)] };

    if (query.cursor) {
      const known = await this.prisma.projectDoer.count({
        where: { AND: [where, { id: query.cursor }] },
      });
      if (!known) throw new BadRequestException('Invalid cursor');
    }

    const rows = await this.prisma.projectDoer.findMany({
      where,
      select: WORK_ITEM_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });

    const page = rows.slice(0, limit);
    return {
      items: page.map(toWorkItem),
      nextCursor: rows.length > limit ? page[page.length - 1].id : null,
    };
  }

  async getProject(doerId: string, id: string): Promise<WorkItem> {
    if (!UUID.test(id)) throw new NotFoundException('Work not found');
    const row = await this.prisma.projectDoer.findFirst({
      where: { id, doerId, OR: [bucketWhere('active'), bucketWhere('closed')] },
      select: WORK_ITEM_SELECT,
    });
    if (!row) throw new NotFoundException('Work not found');
    return toWorkItem(row);
  }

  async getReadiness(userId: string): Promise<Readiness> {
    const { user, profile, payoutOnFile } = await this.loadDoer(userId);
    const state = profile?.verificationStatus ?? VerificationStatus.UNVERIFIED;
    const items: ReadinessItem[] = [
      {
        key: 'profile',
        label: 'Complete your profile',
        done: (profile?.fields.length ?? 0) > 0,
      },
      {
        key: 'portfolio',
        label: 'Add a portfolio item',
        done: Array.isArray(profile?.portfolioItems) && profile.portfolioItems.length > 0,
      },
      {
        key: 'verification',
        label: 'Verify your identity',
        done: state === VerificationStatus.VERIFIED,
        state,
      },
      { key: 'payout', label: 'Add payout details', done: payoutOnFile },
    ];
    const eligibleForOffers =
      state === VerificationStatus.VERIFIED && user?.status === UserStatus.ACTIVE;

    return {
      prompt: eligibleForOffers
        ? "You're ready for offers."
        : state === VerificationStatus.SUBMITTED
          ? "We're checking your details."
          : 'Want to start earning? Get verified.',
      eligibleForOffers,
      items,
      done: items.filter((i) => i.done).length,
      total: items.length,
      training: { recommendedModules: 0, completed: 0, gating: false },
    };
  }

  async getVerification(userId: string): Promise<VerificationState> {
    const { profile, payoutOnFile } = await this.loadDoer(userId);
    const status = profile?.verificationStatus ?? VerificationStatus.UNVERIFIED;
    return {
      status,
      rejectedReason: null,
      submittedAt: null,
      verifiedAt:
        status === VerificationStatus.VERIFIED && profile?.verifiedAt
          ? profile.verifiedAt.toISOString()
          : null,
      documents: [],
      panLast4: null,
      payoutMethodOnFile: payoutOnFile,
    };
  }

  /** No training modules are stored yet (spec §7). */
  listTraining(): { items: never[] } {
    return { items: [] };
  }

  private async loadDoer(userId: string) {
    const [user, profile, payoutAccounts] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: userId }, select: { status: true } }),
      this.prisma.doerProfile.findUnique({
        where: { userId },
        select: {
          fields: true,
          portfolioItems: true,
          verificationStatus: true,
          verifiedAt: true,
          payoutMethod: true,
        },
      }),
      this.prisma.doerPayoutAccount.count({
        where: { doerId: userId, status: { notIn: UNUSABLE_PAYOUT_ACCOUNT } },
      }),
    ]);
    return { user, profile, payoutOnFile: payoutAccounts > 0 || Boolean(profile?.payoutMethod) };
  }
}
