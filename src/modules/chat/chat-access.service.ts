import { Injectable, NotFoundException } from '@nestjs/common';
import {
  ChatChannel,
  MessageSenderRole,
  ProjectDoerStatus,
  ProjectStatus,
  Role,
} from '@prisma/client';
import { PrismaService } from '../../database/prisma/prisma.service';
import { JwtPayload } from '../auth/decorators/current-user.decorator';
import { CATEGORY_DISCIPLINE } from './chat.constants';
import { ChatAccess, ChatProjectRef } from './chat.types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Statuses in which nobody may post (PRD §13.1: Completed and Cancelled are read-only). */
const READ_ONLY_STATUSES: ProjectStatus[] = [
  ProjectStatus.DRAFT,
  ProjectStatus.COMPLETED,
  ProjectStatus.CANCELLED,
];

const ACTIVE_DOER_STATUSES: ProjectDoerStatus[] = [
  ProjectDoerStatus.ACCEPTED,
  ProjectDoerStatus.COMPLETED,
];

const BOTH = [ChatChannel.CLIENT, ChatChannel.INTERNAL];

/**
 * Server-side chat policy layer (PRD §4.2 DEV note). Every chat request, REST or socket,
 * resolves the caller's participation here. A project the caller has no part in is a 404,
 * indistinguishable from a missing project (PRD §18.7).
 */
@Injectable()
export class ChatAccessService {
  constructor(private readonly prisma: PrismaService) {}

  async loadProject(projectIdOrCode: string): Promise<ChatProjectRef> {
    const where = UUID_RE.test(projectIdOrCode)
      ? { id: projectIdOrCode }
      : { projectCode: projectIdOrCode };

    const project = await this.prisma.project.findUnique({
      where,
      select: {
        id: true,
        projectCode: true,
        title: true,
        category: true,
        status: true,
        clientId: true,
        supervisor: { select: { userId: true } },
      },
    });
    if (!project) throw new NotFoundException('Project not found');

    return {
      id: project.id,
      projectCode: project.projectCode,
      title: project.title,
      category: project.category,
      status: project.status,
      clientId: project.clientId,
      supervisorUserId: project.supervisor?.userId ?? null,
    };
  }

  async resolve(projectIdOrCode: string, user: JwtPayload): Promise<ChatAccess> {
    const project = await this.loadProject(projectIdOrCode);
    return this.resolveForProject(project, user);
  }

  async resolveForProject(project: ChatProjectRef, user: JwtPayload): Promise<ChatAccess> {
    const role = user.role as Role;
    const readOnly = READ_ONLY_STATUSES.includes(project.status);

    const base = {
      project,
      userId: user.sub,
      role,
      readOnly,
      discipline: null as string | null,
      doerCode: null as string | null,
    };
    const writableIf = (channels: ChatChannel[]) => (readOnly ? [] : channels);

    switch (role) {
      case Role.CLIENT: {
        if (project.clientId !== user.sub) break;
        return {
          ...base,
          audience: 'client',
          senderRole: MessageSenderRole.CLIENT,
          readable: [ChatChannel.CLIENT],
          writable: writableIf([ChatChannel.CLIENT]),
          canModerate: false,
        };
      }

      case Role.DOER: {
        const assignment = await this.prisma.projectDoer.findFirst({
          where: {
            projectId: project.id,
            doerId: user.sub,
            status: { in: ACTIVE_DOER_STATUSES },
          },
          select: {
            discipline: true,
            doer: { select: { doerProfile: { select: { doerCode: true } } } },
          },
        });
        if (!assignment) break;
        return {
          ...base,
          audience: 'doer',
          senderRole: MessageSenderRole.EXPERT,
          discipline: assignment.discipline || CATEGORY_DISCIPLINE[project.category],
          doerCode: assignment.doer.doerProfile?.doerCode ?? null,
          readable: BOTH,
          writable: writableIf(BOTH),
          canModerate: false,
        };
      }

      case Role.SUPERVISOR: {
        // Supervisors are scoped to the projects assigned to them.
        if (!project.supervisorUserId || project.supervisorUserId !== user.sub) break;
        return {
          ...base,
          audience: 'staff',
          senderRole: MessageSenderRole.COORDINATOR,
          readable: BOTH,
          writable: writableIf(BOTH),
          canModerate: true,
        };
      }

      case Role.QQD:
        // QQD is the coordinator before payment and covers moderation outside supervisor hours.
        return {
          ...base,
          audience: 'staff',
          senderRole: MessageSenderRole.COORDINATOR,
          readable: BOTH,
          writable: writableIf(BOTH),
          canModerate: true,
        };

      case Role.SUPPORT:
        // Read access to all projects; posts into the client thread under the "Support" label.
        return {
          ...base,
          audience: 'staff',
          senderRole: MessageSenderRole.SUPPORT,
          readable: BOTH,
          writable: writableIf([ChatChannel.CLIENT]),
          canModerate: true,
        };

      case Role.ADMIN:
      case Role.FOUNDER:
        // Permission matrix: Admin may clear held messages but does not chat.
        return {
          ...base,
          audience: 'staff',
          senderRole: null,
          readable: BOTH,
          writable: [],
          canModerate: true,
        };
    }

    throw new NotFoundException('Project not found');
  }
}
