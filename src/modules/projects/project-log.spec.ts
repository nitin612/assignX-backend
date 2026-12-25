import { logProjectAction } from './project-log';

const ID = '3f0c1d2e-4b5a-4c6d-8e7f-9a0b1c2d3e4f';

describe('logProjectAction (AC17, spec 9.4)', () => {
  it('logs the task id, the action, the time and whether it worked', () => {
    const logger = { log: jest.fn(), warn: jest.fn() };
    logProjectAction(logger, { projectId: ID, action: 'edit', ok: true });
    expect(JSON.parse(logger.log.mock.calls[0][0])).toEqual({
      event: 'project',
      projectId: ID,
      action: 'edit',
      ok: true,
      at: expect.any(String),
    });
    logProjectAction(logger, { projectId: null, action: 'file.add', ok: false });
    expect(logger.log).toHaveBeenCalledTimes(1);
    expect(JSON.parse(logger.warn.mock.calls[0][0])).toMatchObject({ projectId: null, ok: false });
  });

  it('never lets free text through the id, the action or an extra field', () => {
    const logger = { log: jest.fn(), warn: jest.fn() };
    const secret = 'my thesis, call 98765 43210';
    logProjectAction(logger, { projectId: secret, action: secret, ok: true });
    logProjectAction(logger, { projectId: ID, action: 'edit', ok: true, reason: secret } as never);
    const lines = logger.log.mock.calls.map((c) => c[0] as string);
    expect(lines.join('\n')).not.toMatch(/thesis|98765/);
    expect(JSON.parse(lines[0])).toMatchObject({ projectId: 'invalid', action: 'invalid' });
    expect(Object.keys(JSON.parse(lines[1]))).toEqual(['event', 'projectId', 'action', 'ok', 'at']);
  });
});
