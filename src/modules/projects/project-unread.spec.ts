import { unreadProjectIds } from './project-unread';

describe('unreadProjectIds', () => {
  it('asks the database nothing when there are no tasks', async () => {
    const prisma = { $queryRaw: jest.fn() };
    await expect(unreadProjectIds(prisma as never, 'u', [])).resolves.toEqual(new Set());
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });

  it('returns the ids the query found', async () => {
    const prisma = { $queryRaw: jest.fn().mockResolvedValue([{ project_id: 'b' }]) };
    await expect(unreadProjectIds(prisma as never, 'u', ['a', 'b'])).resolves.toEqual(
      new Set(['b']),
    );
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });
});
