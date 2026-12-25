import { ProjectStatus, Role } from '@prisma/client';
import { ProjectAccessService } from './project-access.service';

const ID = '3f0c1d2e-4b5a-4c6d-8e7f-9a0b1c2d3e4f';
const ROW = {
  id: ID,
  projectCode: 'AX-4B9F21',
  clientId: 'client-1',
  status: ProjectStatus.AWAITING_QUOTE as ProjectStatus,
  supervisor: { userId: 'sup-1' } as { userId: string | null } | null,
};
const REF = {
  id: ID,
  projectCode: 'AX-4B9F21',
  clientId: 'client-1',
  status: ProjectStatus.AWAITING_QUOTE,
};
const as = (role: Role, sub = 'someone') => ({ sub, role, email: 'x@test.dev' });

describe('ProjectAccessService', () => {
  let findUnique: jest.Mock;
  let access: ProjectAccessService;
  const NOT_FOUND = { status: 404, message: 'task not found' };
  const DENIED = { status: 403, message: 'access denied' };

  beforeEach(() => {
    findUnique = jest.fn().mockResolvedValue(ROW);
    access = new ProjectAccessService({ project: { findUnique } } as never);
  });

  describe('openTask', () => {
    it('AC1: the owner gets exactly id, projectCode, clientId and status', async () => {
      await expect(access.openTask(as(Role.CLIENT, 'client-1'), ID)).resolves.toEqual(REF);
    });

    it("AC2: another client's task and a missing task give the same error", async () => {
      const other = await access.openTask(as(Role.CLIENT), ID).catch((e) => e);
      findUnique.mockResolvedValue(null);
      const missing = await access.openTask(as(Role.CLIENT), ID).catch((e) => e);
      expect(other).toMatchObject(NOT_FOUND);
      expect(other.getResponse()).toEqual(missing.getResponse());
    });

    it.each([Role.QQD, Role.SUPPORT, Role.ADMIN, Role.FOUNDER])(
      'AC3: %s opens any task',
      async (role) => {
        await expect(access.openTask(as(role), ID)).resolves.toEqual(REF);
      },
    );

    it('AC4: a supervisor opens only a task assigned to them', async () => {
      await expect(access.openTask(as(Role.SUPERVISOR, 'sup-1'), ID)).resolves.toEqual(REF);
      await expect(access.openTask(as(Role.SUPERVISOR, 'sup-2'), ID)).rejects.toMatchObject(
        NOT_FOUND,
      );
      for (const supervisor of [null, { userId: null }]) {
        findUnique.mockResolvedValue({ ...ROW, supervisor });
        await expect(access.openTask(as(Role.SUPERVISOR, 'sup-1'), ID)).rejects.toMatchObject(
          NOT_FOUND,
        );
      }
    });

    it('AC6: a doer is refused without looking the task up', async () => {
      await expect(access.openTask(as(Role.DOER), ID)).rejects.toMatchObject(DENIED);
      expect(findUnique).not.toHaveBeenCalled();
    });

    it('refuses a role it does not know', async () => {
      await expect(access.openTask(as('NEW_ROLE' as Role), ID)).rejects.toMatchObject(NOT_FOUND);
    });

    it('a DRAFT row is not a task', async () => {
      findUnique.mockResolvedValue({ ...ROW, status: ProjectStatus.DRAFT });
      for (const role of [Role.CLIENT, Role.ADMIN]) {
        await expect(access.openTask(as(role, 'client-1'), ID)).rejects.toMatchObject(NOT_FOUND);
      }
    });

    it('AC8: looks up by id, or by code in upper or lower case', async () => {
      const user = as(Role.ADMIN);
      await access.openTask(user, ID);
      expect(findUnique.mock.calls[0][0].where).toEqual({ id: ID });
      await access.openTask(user, 'AX-4B9F21');
      await access.openTask(user, 'ax-4b9f21');
      expect(findUnique.mock.calls[1][0].where).toEqual({ projectCode: 'AX-4B9F21' });
      expect(findUnique.mock.calls[2][0].where).toEqual({ projectCode: 'AX-4B9F21' });
    });

    it.each(['', ' ', 'a b', 'AX-%', 'AX-4B9F2_', '\0', '../x', 'x'.repeat(500), undefined])(
      'AC16: %j is not a valid id, so the database is not asked',
      async (id) => {
        await expect(access.openTask(as(Role.ADMIN), id as string)).rejects.toMatchObject(
          NOT_FOUND,
        );
        expect(findUnique).not.toHaveBeenCalled();
      },
    );
  });

  describe('ownTask (AC5)', () => {
    it('lets the client who owns it act', async () => {
      await expect(access.ownTask(as(Role.CLIENT, 'client-1'), ID)).resolves.toEqual(REF);
      await expect(access.ownTask(as(Role.CLIENT), ID)).rejects.toMatchObject(NOT_FOUND);
    });

    it('lets a founder act only on tasks they created', async () => {
      await expect(access.ownTask(as(Role.FOUNDER, 'client-1'), ID)).resolves.toEqual(REF);
      await expect(access.ownTask(as(Role.FOUNDER), ID)).rejects.toMatchObject(NOT_FOUND);
    });

    it.each([Role.QQD, Role.SUPPORT, Role.ADMIN, Role.SUPERVISOR, Role.DOER])(
      'refuses %s, even as the owner or the assigned supervisor',
      async (role) => {
        for (const sub of ['client-1', 'sup-1']) {
          await expect(access.ownTask(as(role, sub), ID)).rejects.toMatchObject(DENIED);
        }
      },
    );

    it('AC16: a missing task, a draft and a badly formed id give 404', async () => {
      const user = as(Role.CLIENT, 'client-1');
      await expect(access.ownTask(user, 'a b')).rejects.toMatchObject(NOT_FOUND);
      findUnique.mockResolvedValue({ ...ROW, status: ProjectStatus.DRAFT });
      await expect(access.ownTask(user, ID)).rejects.toMatchObject(NOT_FOUND);
      findUnique.mockResolvedValue(null);
      await expect(access.ownTask(user, ID)).rejects.toMatchObject(NOT_FOUND);
    });
  });
});
