import { NotFoundException } from '@nestjs/common';
import { ChatChannel, MessageSenderRole, ProjectStatus, Role, WorkCategory } from '@prisma/client';
import { ChatAccessService } from './chat-access.service';
import { ChatProjectRef } from './chat.types';

const project = (overrides: Partial<ChatProjectRef> = {}): ChatProjectRef => ({
  id: 'proj-1',
  projectCode: 'AX-000123',
  title: 'Landing page',
  category: WorkCategory.UI_UX_DESIGN,
  status: ProjectStatus.IN_PROGRESS,
  clientId: 'client-1',
  supervisorUserId: 'sup-1',
  ...overrides,
});

const user = (sub: string, role: Role) => ({ sub, role, email: `${sub}@x.test` });

describe('ChatAccessService', () => {
  const findFirst = jest.fn();
  const ticketFindFirst = jest.fn();
  const prisma = {
    projectDoer: { findFirst },
    supportTicket: { findFirst: ticketFindFirst },
  } as any;
  const service = new ChatAccessService(prisma);

  beforeEach(() => {
    findFirst.mockReset();
    ticketFindFirst.mockReset();
  });

  it('gives the owning client the client channel only', async () => {
    const a = await service.resolveForProject(project(), user('client-1', Role.CLIENT));
    expect(a.audience).toBe('client');
    expect(a.readable).toEqual([ChatChannel.CLIENT]);
    expect(a.writable).toEqual([ChatChannel.CLIENT]);
    expect(a.canModerate).toBe(false);
  });

  it('returns 404 for another client', async () => {
    await expect(
      service.resolveForProject(project(), user('client-2', Role.CLIENT)),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('gives an accepted doer both channels as an expert with a discipline', async () => {
    findFirst.mockResolvedValue({ discipline: '', doer: { doerProfile: { doerCode: 'R-1042' } } });
    const a = await service.resolveForProject(project(), user('doer-1', Role.DOER));
    expect(a.senderRole).toBe(MessageSenderRole.EXPERT);
    expect(a.discipline).toBe('Design'); // falls back to the category default
    expect(a.doerCode).toBe('R-1042');
    expect(a.readable).toEqual([ChatChannel.CLIENT, ChatChannel.INTERNAL]);
  });

  it('returns 404 for a doer not on the project', async () => {
    findFirst.mockResolvedValue(null);
    await expect(
      service.resolveForProject(project(), user('doer-9', Role.DOER)),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('scopes supervisors to their assigned projects', async () => {
    const a = await service.resolveForProject(project(), user('sup-1', Role.SUPERVISOR));
    expect(a.senderRole).toBe(MessageSenderRole.COORDINATOR);
    expect(a.canModerate).toBe(true);
    await expect(
      service.resolveForProject(project(), user('sup-2', Role.SUPERVISOR)),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('lets QQD coordinate any project (before payment there is no supervisor)', async () => {
    const a = await service.resolveForProject(
      project({ supervisorUserId: null, status: ProjectStatus.UNDER_REVIEW }),
      user('qqd-1', Role.QQD),
    );
    expect(a.senderRole).toBe(MessageSenderRole.COORDINATOR);
    expect(a.writable).toContain(ChatChannel.CLIENT);
  });

  it('lets support post only in the client channel, and only during an open ticket', async () => {
    ticketFindFirst.mockResolvedValue({ id: 't-1' });
    const a = await service.resolveForProject(project(), user('sup-x', Role.SUPPORT));
    expect(a.senderRole).toBe(MessageSenderRole.SUPPORT);
    expect(a.writable).toEqual([ChatChannel.CLIENT]);
    expect(ticketFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          projectId: { in: ['proj-1', 'AX-000123'] },
          status: { not: 'Resolved' },
        }),
      }),
    );
  });

  /**
   * CH-007: who may post where, by project stage (PRD §13.1, §11.3, permission matrix).
   * `-` means the channel is writable; anything else is the blocked reason.
   */
  describe('posting rules (CH-007)', () => {
    const PRE = ProjectStatus.AWAITING_QUOTE;
    const POST = ProjectStatus.IN_PROGRESS;
    const DONE = ProjectStatus.COMPLETED;

    type Row = [string, Role, string, ProjectStatus, string, string];
    const rows: Row[] = [
      // label,                 role,            user,       status, client,                    internal
      ['client pre-payment', Role.CLIENT, 'client-1', PRE, '-', 'n/a'],
      ['client in progress', Role.CLIENT, 'client-1', POST, '-', 'n/a'],
      ['client completed', Role.CLIENT, 'client-1', DONE, 'read_only', 'n/a'],
      ['QQD pre-payment', Role.QQD, 'qqd-1', PRE, '-', 'read_only_role'],
      ['QQD after payment', Role.QQD, 'qqd-1', POST, 'coordinator_handed_over', 'read_only_role'],
      [
        'supervisor pre-payment',
        Role.SUPERVISOR,
        'sup-1',
        PRE,
        'not_coordinator_yet',
        'not_coordinator_yet',
      ],
      ['supervisor in progress', Role.SUPERVISOR, 'sup-1', POST, '-', '-'],
      ['supervisor completed', Role.SUPERVISOR, 'sup-1', DONE, 'read_only', 'read_only'],
      ['doer pre-payment', Role.DOER, 'doer-1', PRE, 'not_started', 'not_started'],
      ['doer in progress', Role.DOER, 'doer-1', POST, '-', '-'],
      ['support, no open ticket', Role.SUPPORT, 'sp-1', POST, 'no_open_ticket', 'read_only_role'],
      ['admin', Role.ADMIN, 'admin-1', POST, 'read_only_role', 'read_only_role'],
      ['admin completed', Role.ADMIN, 'admin-1', DONE, 'read_only_role', 'read_only_role'],
    ];

    it.each(rows)('%s', async (_label, role, sub, status, client, internal) => {
      findFirst.mockResolvedValue({
        discipline: 'Design',
        doer: { doerProfile: { doerCode: 'D-1' } },
      });
      ticketFindFirst.mockResolvedValue(null);
      const a = await service.resolveForProject(project({ status }), user(sub, role));

      const check = (channel: ChatChannel, expected: string) => {
        if (expected === 'n/a') {
          expect(a.readable).not.toContain(channel);
        } else if (expected === '-') {
          expect(a.writable).toContain(channel);
          expect(a.blocked[channel]).toBeUndefined();
        } else {
          expect(a.writable).not.toContain(channel);
          expect(a.blocked[channel]).toBe(expected);
        }
      };
      check(ChatChannel.CLIENT, client);
      check(ChatChannel.INTERNAL, internal);
    });
  });

  it('lets admins read and moderate but never send', async () => {
    const a = await service.resolveForProject(project(), user('admin-1', Role.ADMIN));
    expect(a.senderRole).toBeNull();
    expect(a.writable).toEqual([]);
    expect(a.canModerate).toBe(true);
  });

  it.each([ProjectStatus.COMPLETED, ProjectStatus.CANCELLED])(
    'makes %s projects read-only for everyone',
    async (status) => {
      const a = await service.resolveForProject(project({ status }), user('client-1', Role.CLIENT));
      expect(a.readOnly).toBe(true);
      expect(a.writable).toEqual([]);
      const q = await service.resolveForProject(project({ status }), user('qqd-1', Role.QQD));
      expect(q.writable).toEqual([]);
    },
  );
});
