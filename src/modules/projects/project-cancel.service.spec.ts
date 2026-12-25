import { Logger, UnprocessableEntityException } from '@nestjs/common';
import { PaymentOrderStatus, ProjectStatus, Role } from '@prisma/client';
import { ProjectCancelService } from './project-cancel.service';

const ID = '3f0c1d2e-4b5a-4c6d-8e7f-9a0b1c2d3e4f';
const USER = { sub: 'client-1', role: Role.CLIENT, email: 'x@test.dev' };
const NOW = new Date('2026-12-25T10:00:00.000Z');
const MINUTE = 60_000;
const REASON = 'my secret reason';

const TASK = {
  id: ID,
  projectCode: 'AX-4B9F21',
  title: 'Logo',
  status: ProjectStatus.AWAITING_PAYMENT as ProjectStatus,
  paidAt: null as Date | null,
  cancelledAt: null as Date | null,
  cancellationReason: null as string | null,
};
const order = (ageMs: number, over: object = {}) => ({
  id: 'order-1',
  status: PaymentOrderStatus.CREATED,
  paidAt: null,
  supersededAt: null,
  createdAt: new Date(NOW.getTime() - ageMs),
  ...over,
});

describe('ProjectCancelService', () => {
  let task: typeof TASK;
  let orders: ReturnType<typeof order>[];
  let calls: string[];
  let lines: string[];
  const step = <T>(name: string, value: () => T) =>
    jest.fn((..._args: unknown[]) => {
      calls.push(name);
      return Promise.resolve(value());
    });
  let tx: {
    $queryRaw: jest.Mock;
    project: { findUniqueOrThrow: jest.Mock; update: jest.Mock };
    paymentOrder: { findMany: jest.Mock; updateMany: jest.Mock };
    auditLog: { create: jest.Mock };
  };
  let $transaction: jest.Mock;
  let notify: jest.Mock;
  let chat: jest.Mock;
  let ownTask: jest.Mock;
  let service: ProjectCancelService;

  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
    task = { ...TASK };
    orders = [];
    calls = [];
    lines = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((...parts: unknown[]) => void lines.push(JSON.stringify(parts)));
    }
    tx = {
      $queryRaw: step('lock', () => [{ id: ID }]),
      project: {
        findUniqueOrThrow: step('read', () => task),
        update: jest.fn(({ data }: { data: Partial<typeof TASK> }) => {
          calls.push('update');
          return Promise.resolve({ ...task, ...data });
        }),
      },
      paymentOrder: {
        findMany: step('orders', () => orders),
        updateMany: step('supersede', () => ({ count: 1 })),
      },
      auditLog: { create: step('audit', () => ({})) },
    };
    $transaction = jest.fn(async (run: (client: typeof tx) => Promise<unknown>) => {
      const result = await run(tx);
      calls.push('commit');
      return result;
    });
    notify = step('notify', () => ({}));
    chat = step('chat', () => undefined);
    ownTask = jest.fn().mockResolvedValue({ id: ID });
    service = new ProjectCancelService(
      { $transaction, notification: { create: notify } } as never,
      { ownTask } as never,
      { onProjectEvent: chat } as never,
    );
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  const expectNothingSaved = () => {
    for (const name of ['update', 'supersede', 'audit', 'notify', 'chat']) {
      expect(calls).not.toContain(name);
    }
  };

  it('locks first, checks and saves inside the transaction, and tells people after it', async () => {
    await expect(service.cancel(USER, ID, REASON)).resolves.toEqual({
      id: ID,
      status: 'cancelled',
      statusLabel: 'Cancelled',
      cancelledAt: NOW.toISOString(),
    });
    expect(calls).toEqual([
      'lock',
      'read',
      'orders',
      'update',
      'audit',
      'commit',
      'notify',
      'chat',
    ]);
    expect(tx.$queryRaw.mock.calls[0][0].join('?')).toMatch(/FROM projects .*FOR UPDATE/s);
    expect(tx.project.update.mock.calls[0][0]).toMatchObject({
      where: { id: ID },
      data: {
        status: 'CANCELLED',
        cancelledAt: NOW,
        cancellationReason: 'CLIENT_CANCELLED',
        cancelReason: REASON,
      },
    });
    expect(chat).toHaveBeenCalledWith(ID, 'cancelled', { eventId: `cancelled:${ID}` });
  });

  it('writes who, what and when to the audit log, without the reason', async () => {
    await service.cancel(USER, ID, REASON);
    const { data } = tx.auditLog.create.mock.calls[0][0];
    expect(data).toMatchObject({
      actorId: 'client-1',
      role: 'CLIENT',
      action: 'PROJECT_CANCELLED',
      targetType: 'project',
      targetId: ID,
    });
    expect(JSON.stringify([data, notify.mock.calls, lines])).not.toContain(REASON);
  });

  it('saves no reason when there is none', async () => {
    await service.cancel(USER, ID);
    expect(tx.project.update.mock.calls[0][0].data.cancelReason).toBeNull();
  });

  it.each([
    [0, 409],
    [14 * MINUTE, 409],
    [15 * MINUTE - 1, 409],
    [15 * MINUTE, 200],
    [16 * MINUTE, 200],
  ])('AC9: a payment started %i ms ago gives %i', async (age, status) => {
    orders = [order(age)];
    const result = await service.cancel(USER, ID).then(
      () => 200,
      (e: { getStatus(): number }) => e.getStatus(),
    );
    expect(result).toBe(status);
    if (status === 409) return expectNothingSaved();
    expect(tx.paymentOrder.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['order-1'] } },
      data: { status: 'SUPERSEDED', supersededAt: NOW },
    });
  });

  it('AC9: the 15 minutes are counted after the wait for the lock, not before it', async () => {
    orders = [order(14 * MINUTE)];
    tx.$queryRaw.mockImplementation(() => {
      jest.setSystemTime(new Date(NOW.getTime() + MINUTE));
      return Promise.resolve([{ id: ID }]);
    });
    await expect(service.cancel(USER, ID)).resolves.toMatchObject({
      cancelledAt: new Date(NOW.getTime() + MINUTE).toISOString(),
    });
  });

  it.each([
    ['a payment order that is paid', { status: PaymentOrderStatus.PAID, paidAt: NOW }],
    ['an open payment order with a paid time', { paidAt: NOW }],
  ])('AC8: %s counts as paid, even when the task does not say so yet', async (_name, over) => {
    orders = [order(60 * MINUTE, over)];
    await expect(service.cancel(USER, ID)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expectNothingSaved();
  });

  it('AC8: a paid task is refused with the code, before the payment orders are looked at', async () => {
    task.paidAt = NOW;
    orders = [order(MINUTE)];
    const error = await service.cancel(USER, ID).catch((e) => e);
    expect(error.getResponse()).toEqual({
      message: 'This task can no longer be cancelled here. Please contact Support.',
      code: 'CANCEL_NOT_ALLOWED',
    });
    expectNothingSaved();
  });

  it('AC11: a task the client already cancelled is only read', async () => {
    const cancelledAt = new Date('2026-12-01T00:00:00.000Z');
    Object.assign(task, {
      status: 'CANCELLED',
      cancelledAt,
      cancellationReason: 'CLIENT_CANCELLED',
    });
    await expect(service.cancel(USER, ID, 'other words')).resolves.toMatchObject({
      status: 'cancelled',
      cancelledAt: cancelledAt.toISOString(),
    });
    expectNothingSaved();
  });

  it.each(['QUOTE_EXPIRED', 'REFUNDED', 'ADMIN', null])(
    'AC8, AC11: a task cancelled another way (%s) is refused',
    async (cancellationReason) => {
      Object.assign(task, { status: 'CANCELLED', cancelledAt: NOW, cancellationReason });
      await expect(service.cancel(USER, ID)).rejects.toMatchObject({ status: 422 });
      expectNothingSaved();
    },
  );

  it('AC12: a failed notification does not stop the chat line, and the reverse', async () => {
    notify.mockRejectedValue(new Error(REASON));
    chat.mockRejectedValue(new Error(REASON));
    await expect(service.cancel(USER, ID, REASON)).resolves.toMatchObject({ status: 'cancelled' });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(chat).toHaveBeenCalledTimes(1);
    expect(lines.join('\n')).toMatch(/cancel\.notification/);
    expect(lines.join('\n')).toMatch(/cancel\.chat/);
    expect(lines.join('\n')).not.toContain(REASON);
  });

  it('a database error is not passed on, because it could quote the reason', async () => {
    tx.auditLog.create.mockRejectedValue(new Error(`Failing row contains (${REASON})`));
    const error = await service.cancel(USER, ID, REASON).catch((e) => e);
    expect(error.getStatus()).toBe(500);
    expect(`${error.stack} ${JSON.stringify(error)} ${lines.join()}`).not.toContain(REASON);
    expect(notify).not.toHaveBeenCalled();
    expect(chat).not.toHaveBeenCalled();
  });

  it('a task that disappears before the lock gives 404', async () => {
    tx.$queryRaw.mockResolvedValue([]);
    await expect(service.cancel(USER, ID)).rejects.toMatchObject({
      status: 404,
      message: 'task not found',
    });
    expectNothingSaved();
  });
});
