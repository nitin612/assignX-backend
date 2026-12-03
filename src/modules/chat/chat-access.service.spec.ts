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
  const prisma = { projectDoer: { findFirst } } as any;
  const service = new ChatAccessService(prisma);

  beforeEach(() => findFirst.mockReset());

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

  it('lets support post only in the client channel', async () => {
    const a = await service.resolveForProject(project(), user('sup-x', Role.SUPPORT));
    expect(a.senderRole).toBe(MessageSenderRole.SUPPORT);
    expect(a.writable).toEqual([ChatChannel.CLIENT]);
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
