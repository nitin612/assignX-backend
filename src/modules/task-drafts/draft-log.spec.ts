import { logDraftAction } from './draft-log';

const ID = '3f0c1d2e-4b5a-4c6d-8e7f-9a0b1c2d3e4f';

function capture() {
  const lines: string[] = [];
  const logger = { log: (m: string) => lines.push(m), warn: (m: string) => lines.push(m) };
  return { lines, logger };
}

describe('logDraftAction', () => {
  it('AC14 (8.7): logs the draft id, the action, the time and whether it worked', () => {
    const { lines, logger } = capture();
    const before = Date.now();
    logDraftAction(logger, { draftId: ID, action: 'update', ok: true });
    logDraftAction(logger, { draftId: null, action: 'file.add', ok: false });
    const [first, second] = lines.map((l) => JSON.parse(l));
    expect(first).toEqual({
      event: 'task_draft',
      draftId: ID,
      action: 'update',
      ok: true,
      at: expect.any(String),
    });
    expect(new Date(first.at).getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(second).toMatchObject({ draftId: null, action: 'file.add', ok: false });
  });

  it('logs a failure as a warning', () => {
    const logger = { log: jest.fn(), warn: jest.fn() };
    logDraftAction(logger, { draftId: ID, action: 'submit', ok: false });
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.log).not.toHaveBeenCalled();
  });

  it('AC13 (8.6): free text can never reach the log through the id or the action', () => {
    const { lines, logger } = capture();
    const secret = 'I need my thesis on composting written, call me on 98765 43210';
    logDraftAction(logger, { draftId: secret, action: secret, ok: true });
    logDraftAction(logger, {
      draftId: ID,
      action: 'update',
      ok: true,
      description: secret,
    } as never);
    expect(lines.join('\n')).not.toContain('thesis');
    expect(lines.join('\n')).not.toContain('98765');
    expect(JSON.parse(lines[0])).toMatchObject({ draftId: 'invalid', action: 'invalid' });
    expect(Object.keys(JSON.parse(lines[1]))).toEqual(['event', 'draftId', 'action', 'ok', 'at']);
  });
});
