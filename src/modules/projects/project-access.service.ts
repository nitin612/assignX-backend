import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ProjectStatus, Role } from '@prisma/client';
import { PrismaService } from '../../database/prisma/prisma.service';
import { JwtPayload } from '../auth/decorators/current-user.decorator';

export const TASK_NOT_FOUND = 'task not found';
export const ACCESS_DENIED = 'access denied';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Anything else cannot be a task code, so it never reaches the database. */
const CODE = /^[A-Z0-9-]{1,40}$/;

/** What the access checks tell about a task. */
export interface TaskRef {
  id: string;
  projectCode: string;
  clientId: string;
  status: ProjectStatus;
}

type LoadedTask = TaskRef & { supervisor: { userId: string | null } | null };

/**
 * Who may open or change a task (work spec 1.2 to 1.7). Staff access is the same as in chat.
 * A task the caller may not see gives the same 404 as a task that does not exist. That
 * includes a DRAFT row, which is not a task.
 */
@Injectable()
export class ProjectAccessService {
  constructor(private readonly prisma: PrismaService) {}

  /** For reading: the owner and allowed staff. 403 for a doer, otherwise 404 when refused. */
  async openTask(user: JwtPayload, idOrCode: string): Promise<TaskRef> {
    // Before the lookup, so a doer cannot learn which tasks exist.
    if (user.role === Role.DOER) throw new ForbiddenException(ACCESS_DENIED);
    const task = await this.load(idOrCode);
    if (!task || !canOpen(user, task)) throw new NotFoundException(TASK_NOT_FOUND);
    return toRef(task);
  }

  /** For edit and cancel: only the client who owns it, or a founder who created it. */
  async ownTask(user: JwtPayload, idOrCode: string): Promise<TaskRef> {
    if (user.role !== Role.CLIENT && user.role !== Role.FOUNDER) {
      throw new ForbiddenException(ACCESS_DENIED);
    }
    const task = await this.load(idOrCode);
    if (!task || task.clientId !== user.sub) throw new NotFoundException(TASK_NOT_FOUND);
    return toRef(task);
  }

  /** Finds a task by its id, or by its code in upper or lower case (work spec 6.1). */
  private async load(idOrCode: string): Promise<LoadedTask | null> {
    if (typeof idOrCode !== 'string') return null;
    const code = idOrCode.toUpperCase();
    if (!CODE.test(code)) return null;
    const task = await this.prisma.project.findUnique({
      where: UUID.test(idOrCode) ? { id: idOrCode } : { projectCode: code },
      select: {
        id: true,
        projectCode: true,
        clientId: true,
        status: true,
        supervisor: { select: { userId: true } },
      },
    });
    return task && task.status !== ProjectStatus.DRAFT ? task : null;
  }
}

function canOpen(user: JwtPayload, task: LoadedTask): boolean {
  switch (user.role as Role) {
    case Role.CLIENT:
      return task.clientId === user.sub;
    case Role.SUPERVISOR:
      return !!task.supervisor?.userId && task.supervisor.userId === user.sub;
    case Role.QQD:
    case Role.SUPPORT:
    case Role.ADMIN:
    case Role.FOUNDER:
      return true;
    default:
      return false;
  }
}

function toRef({ id, projectCode, clientId, status }: LoadedTask): TaskRef {
  return { id, projectCode, clientId, status };
}
