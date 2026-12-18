import { ProjectStatus, WorkCategory } from '@prisma/client';
import { ChatLifecycleService } from './chat-lifecycle.service';
import { SYSTEM_MESSAGE_TEMPLATES } from './chat.constants';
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

describe('ChatLifecycleService (CH-002)', () => {
  const postSystemMessage = jest.fn();
  const loadProject = jest.fn();
  const projectDoerFindMany = jest.fn();
  const emit = jest.fn();
  const leaveRooms = jest.fn();

  const service = new ChatLifecycleService(
    { projectDoer: { findMany: projectDoerFindMany } } as never,
    { postSystemMessage } as never,
    { loadProject } as never,
    { emit, leaveRooms } as never,
  );

  beforeEach(() => {
    jest.resetAllMocks();
    loadProject.mockResolvedValue(project());
    projectDoerFindMany.mockResolvedValue([]);
  });

  it('posts the system message with its idempotency key, then announces the change', async () => {
    await service.onProjectEvent('proj-1', 'expert_assigned', {
      discipline: 'Design',
      eventId: 'offer-7:accepted',
    });

    expect(postSystemMessage).toHaveBeenCalledWith(
      'proj-1',
      'expert_assigned',
      { discipline: 'Design' },
      'offer-7:accepted',
    );
    const rooms = emit.mock.calls
      .filter(([, event]) => event === 'project:updated')
      .map(([r]) => r);
    expect(rooms).toEqual([
      'p:proj-1:client:client',
      'p:proj-1:client:doer',
      'p:proj-1:client:staff',
      'p:proj-1:internal:doer',
      'p:proj-1:internal:staff',
    ]);
    expect(emit).toHaveBeenCalledWith(expect.any(String), 'project:updated', {
      projectId: 'proj-1',
      projectCode: 'AX-000123',
      status: 'in_progress',
      readOnly: false,
    });
  });

  it('never fails the caller: a posting error is logged and the change is still announced', async () => {
    postSystemMessage.mockRejectedValue(new Error('db down'));
    await expect(service.onProjectEvent('proj-1', 'task_submitted')).resolves.toBeUndefined();
    expect(emit).toHaveBeenCalledWith(expect.any(String), 'project:updated', expect.anything());
  });

  it('reports a completed project as read-only', async () => {
    loadProject.mockResolvedValue(project({ status: ProjectStatus.COMPLETED }));
    await service.notifyProjectChanged('proj-1');
    expect(emit).toHaveBeenCalledWith(
      expect.any(String),
      'project:updated',
      expect.objectContaining({ status: 'completed', readOnly: true }),
    );
  });

  it('removes a removed doer from the project rooms and tells them', async () => {
    projectDoerFindMany.mockResolvedValue([{ doerId: 'doer-9' }]);
    await service.notifyProjectChanged('proj-1');

    expect(leaveRooms).toHaveBeenCalledWith('u:doer-9', [
      'p:proj-1:client:doer',
      'p:proj-1:internal:doer',
    ]);
    expect(emit).toHaveBeenCalledWith('u:doer-9', 'chat:access-revoked', { projectId: 'proj-1' });
  });

  it('words the expert line per PRD §13.3 without naming anyone', () => {
    expect(SYSTEM_MESSAGE_TEMPLATES.expert_assigned({ discipline: 'Design' })).toBe(
      'A design expert has been allotted to your project',
    );
    expect(SYSTEM_MESSAGE_TEMPLATES.additional_expert_assigned({ discipline: 'Writing' })).toBe(
      'A writing expert has joined your project',
    );
  });
});
