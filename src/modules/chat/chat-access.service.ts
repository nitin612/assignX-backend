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
import { ChatAccess, ChatProjectRef, WriteBlockReason } from './chat.types';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Statuses in which nobody may post (PRD §13.1: Completed and Cancelled are read-only). */
export const READ_ONLY_STATUSES: ProjectStatus[] = [
  ProjectStatus.DRAFT,
  ProjectStatus.COMPLETED,
  ProjectStatus.CANCELLED,
];

const ACTIVE_DOER_STATUSES: ProjectDoerStatus[] = [
  ProjectDoerStatus.ACCEPTED,
  ProjectDoerStatus.COMPLETED,
];

/** Before payment the coordinator is QQD (PRD §13.1); the supervisor takes over at payment. */
const PRE_PAYMENT_STATUSES: ProjectStatus[] = [
  ProjectStatus.UNDER_REVIEW,
  ProjectStatus.AWAITING_QUOTE,
  ProjectStatus.AWAITING_PAYMENT,
];

/** A support ticket blocks nothing once it reaches this status (SupportTicket.status). */
const RESOLVED_TICKET_STATUS = 'Resolved';

const BOTH = [ChatChannel.CLIENT, ChatChannel.INTERNAL];

/**
 * Applies the posting rule to every readable channel. A role that never posts keeps
 * `read_only_role` even on a closed project; otherwise a closed project wins over stage rules.
 */
function writeAccess(
  readable: ChatChannel[],
  readOnly: boolean,
  stageReason: (channel: ChatChannel) => WriteBlockReason | null,
): Pick<ChatAccess, 'writable' | 'blocked'> {
  const writable: ChatChannel[] = [];
  const blocked: ChatAccess['blocked'] = {};
  for (const channel of readable) {
    let reason = stageReason(channel);
    if (reason !== 'read_only_role' && readOnly) reason = 'read_only';
    if (reason) blocked[channel] = reason;
    else writable.push(channel);
  }
  return { writable, blocked };
}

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
    const prePayment = PRE_PAYMENT_STATUSES.includes(project.status);

    switch (role) {
      case Role.CLIENT: {
        if (project.clientId !== user.sub) break;
        const readable = [ChatChannel.CLIENT];
        return {
          ...base,
          audience: 'client',
          senderRole: MessageSenderRole.CLIENT,
          readable,
          ...writeAccess(readable, readOnly, () => null),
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
          // Experts post once the work is under way (they are only assigned after payment).
          ...writeAccess(BOTH, readOnly, () => (prePayment ? 'not_started' : null)),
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
          // The supervisor enters the same thread as Coordinator at payment (FR-CH-002).
          ...writeAccess(BOTH, readOnly, () => (prePayment ? 'not_coordinator_yet' : null)),
          canModerate: true,
        };
      }

      case Role.QQD:
        // QQD is the coordinator before payment and covers moderation outside supervisor hours.
        // The internal channel is supervisor and doers only: QQD reads it but does not post.
        return {
          ...base,
          audience: 'staff',
          senderRole: MessageSenderRole.COORDINATOR,
          readable: BOTH,
          ...writeAccess(BOTH, readOnly, (c) =>
            c === ChatChannel.INTERNAL
              ? 'read_only_role'
              : prePayment
                ? null
                : 'coordinator_handed_over',
          ),
          canModerate: true,
        };

      case Role.SUPPORT: {
        // Read access to all projects; joins the client thread under the "Support" label only
        // while an escalation (an unresolved ticket on this project) is open (PRD §11.3).
        const openTicket = readOnly ? false : await this.hasOpenTicket(project);
        return {
          ...base,
          audience: 'staff',
          senderRole: MessageSenderRole.SUPPORT,
          readable: BOTH,
          ...writeAccess(BOTH, readOnly, (c) =>
            c === ChatChannel.INTERNAL ? 'read_only_role' : openTicket ? null : 'no_open_ticket',
          ),
          canModerate: true,
        };
      }

      case Role.ADMIN:
      case Role.FOUNDER:
        // Permission matrix: Admin may clear held messages but does not chat.
        return {
          ...base,
          audience: 'staff',
          senderRole: null,
          readable: BOTH,
          ...writeAccess(BOTH, readOnly, () => 'read_only_role'),
          canModerate: true,
        };
    }

    throw new NotFoundException('Project not found');
  }

  /** Tickets store the project as an id or a project code (legacy rows), so both are checked. */
  private async hasOpenTicket(project: ChatProjectRef): Promise<boolean> {
    const ticket = await this.prisma.supportTicket.findFirst({
      where: {
        projectId: { in: [project.id, project.projectCode] },
        status: { not: RESOLVED_TICKET_STATUS },
      },
      select: { id: true },
    });
    return ticket !== null;
  }
}
