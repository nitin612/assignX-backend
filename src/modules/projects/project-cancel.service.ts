import {
  ConflictException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { CancellationReason, PaymentOrderStatus, Prisma, ProjectStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma/prisma.service';
import { JwtPayload } from '../auth/decorators/current-user.decorator';
import { ChatLifecycleService } from '../chat/chat-lifecycle.service';
import { ProjectAccessService, TASK_NOT_FOUND } from './project-access.service';
import { logProjectAction } from './project-log';
import { CANCELLABLE_STATUSES, statusLabel, toWireStatus, WireStatus } from './project-status';

export const CANCEL_NOT_ALLOWED = 'CANCEL_NOT_ALLOWED';
const NOT_ALLOWED_MESSAGE = 'This task can no longer be cancelled here. Please contact Support.';
const PAYMENT_IN_PROGRESS =
  'A payment for this task is in progress. Please wait a moment and try again.';
const CANCEL_FAILED = 'could not cancel the task, please try again';

/** An unfinished payment stops a cancel for this long after it was started (work spec 8.9). */
const PAYMENT_WINDOW_MS = 15 * 60_000;
const OPEN_ORDER: readonly PaymentOrderStatus[] = [
  PaymentOrderStatus.CREATED,
  PaymentOrderStatus.ATTEMPTED,
];

export interface CancelledTask {
  id: string;
  status: WireStatus;
  statusLabel: string;
  cancelledAt: string | null;
}

const TASK_SELECT = {
  id: true,
  projectCode: true,
  title: true,
  status: true,
  paidAt: true,
  cancelledAt: true,
  cancellationReason: true,
} satisfies Prisma.ProjectSelect;
type Task = Prisma.ProjectGetPayload<{ select: typeof TASK_SELECT }>;

/**
 * The lock rule shared by quotes, payment, edit and cancel: call this first in the
 * transaction, and only then read, check and save the task. Whoever comes second waits here
 * and then sees what the first one saved. Needs the READ COMMITTED isolation level.
 */
export async function lockTask(tx: Prisma.TransactionClient, id: string): Promise<void> {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM projects WHERE id = ${id}::uuid FOR UPDATE`;
  if (locked.length === 0) throw new NotFoundException(TASK_NOT_FOUND);
}

/** Cancel a task before payment (work spec section 8). */
@Injectable()
export class ProjectCancelService {
  private readonly logger = new Logger(ProjectCancelService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ProjectAccessService,
    private readonly chatLifecycle: ChatLifecycleService,
  ) {}

  /** `reason` is the client's own words: saved on the task and written nowhere else. */
  async cancel(user: JwtPayload, taskId: string, reason?: string | null): Promise<CancelledTask> {
    const { id } = await this.access.ownTask(user, taskId);
    let outcome: { cancelledNow: boolean; task: Task };
    try {
      outcome = await this.prisma.$transaction(
        (tx) => this.cancelLocked(tx, user, id, reason ?? null),
        { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 10_000 },
      );
    } catch (error) {
      logProjectAction(this.logger, { projectId: id, action: 'cancel', ok: false });
      if (error instanceof HttpException) throw error;
      // Not passed on: a database error can quote the row, and with it the reason.
      throw new InternalServerErrorException(CANCEL_FAILED);
    }

    const { task } = outcome;
    // Only for the request that cancelled the task, so nothing is repeated (work spec 8.11).
    if (outcome.cancelledNow) {
      logProjectAction(this.logger, { projectId: id, action: 'cancel', ok: true });
      await this.afterCancel(task, user.sub);
    }
    return {
      id: task.id,
      status: toWireStatus(task.status),
      statusLabel: statusLabel(task.status),
      cancelledAt: task.cancelledAt?.toISOString() ?? null,
    };
  }

  private async cancelLocked(
    tx: Prisma.TransactionClient,
    user: JwtPayload,
    id: string,
    reason: string | null,
  ): Promise<{ cancelledNow: boolean; task: Task }> {
    await lockTask(tx, id);
    const now = new Date(); // after the wait for the lock
    const task = await tx.project.findUniqueOrThrow({ where: { id }, select: TASK_SELECT });

    if (
      task.status === ProjectStatus.CANCELLED &&
      task.cancellationReason === CancellationReason.CLIENT_CANCELLED
    ) {
      return { cancelledNow: false, task };
    }
    if (!CANCELLABLE_STATUSES.includes(task.status) || task.paidAt) throw notAllowed();
    await this.closePaymentOrders(tx, id, now);

    const cancelled = await tx.project.update({
      where: { id },
      data: {
        status: ProjectStatus.CANCELLED,
        cancelledAt: now,
        cancellationReason: CancellationReason.CLIENT_CANCELLED,
        cancelReason: reason,
      },
      select: TASK_SELECT,
    });
    await tx.auditLog.create({
      data: {
        actorId: user.sub,
        role: user.role,
        action: 'PROJECT_CANCELLED',
        targetType: 'project',
        targetId: id,
        beforeJson: { status: task.status },
        afterJson: { status: ProjectStatus.CANCELLED },
      },
    });
    return { cancelledNow: true, task: cancelled };
  }

  /** Refuses when money was paid or may be on its way. Closes an old unfinished order. */
  private async closePaymentOrders(
    tx: Prisma.TransactionClient,
    projectId: string,
    now: Date,
  ): Promise<void> {
    const orders = await tx.paymentOrder.findMany({
      where: { projectId, status: { in: [...OPEN_ORDER, PaymentOrderStatus.PAID] } },
      select: { id: true, status: true, paidAt: true, supersededAt: true, createdAt: true },
    });
    if (orders.some((o) => o.status === PaymentOrderStatus.PAID || o.paidAt)) throw notAllowed();

    const open = orders.filter((o) => !o.supersededAt);
    const windowStart = now.getTime() - PAYMENT_WINDOW_MS;
    if (open.some((o) => o.createdAt.getTime() > windowStart)) {
      throw new ConflictException(PAYMENT_IN_PROGRESS);
    }
    if (open.length > 0) {
      await tx.paymentOrder.updateMany({
        where: { id: { in: open.map((o) => o.id) } },
        data: { status: PaymentOrderStatus.SUPERSEDED, supersededAt: now },
      });
    }
  }

  /** Done after the task is saved: a failure never undoes the cancel (work spec 8.12). */
  private async afterCancel(task: Task, clientId: string): Promise<void> {
    try {
      await this.prisma.notification.create({
        data: {
          userId: clientId,
          category: 'work',
          title: 'Task cancelled',
          message: `Your task "${task.title}" (${task.projectCode}) was cancelled.`,
          projectId: task.id,
          projectTitle: task.title,
          actionRoute: `/work/${task.id}`,
        },
      });
    } catch {
      logProjectAction(this.logger, {
        projectId: task.id,
        action: 'cancel.notification',
        ok: false,
      });
    }
    try {
      await this.chatLifecycle.onProjectEvent(task.id, 'cancelled', {
        eventId: `cancelled:${task.id}`,
      });
    } catch {
      logProjectAction(this.logger, { projectId: task.id, action: 'cancel.chat', ok: false });
    }
  }
}

function notAllowed(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    message: NOT_ALLOWED_MESSAGE,
    code: CANCEL_NOT_ALLOWED,
  });
}
