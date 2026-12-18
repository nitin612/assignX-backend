import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma/prisma.service';
import { ChatRealtimeService } from './chat-realtime.service';
import { CHAT_SLA_INTERVAL_MS, ChatSlaService } from './chat-sla.service';

describe('ChatSlaService schedule', () => {
  const make = (enabled: boolean) => {
    const config = { get: jest.fn().mockReturnValue(enabled) } as unknown as ConfigService;
    const service = new ChatSlaService({} as PrismaService, {} as ChatRealtimeService, config);
    const runOnce = jest.spyOn(service, 'runOnce').mockResolvedValue({ notified: 0, escalated: 0 });
    return { service, runOnce };
  };

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('does nothing unless CHAT_SLA_JOB_ENABLED is on', () => {
    const { service, runOnce } = make(false);
    service.onModuleInit();
    jest.advanceTimersByTime(CHAT_SLA_INTERVAL_MS * 3);
    expect(runOnce).not.toHaveBeenCalled();
  });

  it('runs one pass a minute when enabled, and stops on shutdown', async () => {
    const { service, runOnce } = make(true);
    service.onModuleInit();
    await jest.advanceTimersByTimeAsync(CHAT_SLA_INTERVAL_MS * 2);
    expect(runOnce).toHaveBeenCalledTimes(2);
    service.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(CHAT_SLA_INTERVAL_MS * 2);
    expect(runOnce).toHaveBeenCalledTimes(2);
  });

  it('skips a tick while the previous pass is still running', async () => {
    const { service, runOnce } = make(true);
    let finish!: () => void;
    runOnce.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ notified: 0, escalated: 0 });
        }),
    );
    service.onModuleInit();
    await jest.advanceTimersByTimeAsync(CHAT_SLA_INTERVAL_MS * 3);
    expect(runOnce).toHaveBeenCalledTimes(1);
    finish();
    await jest.advanceTimersByTimeAsync(CHAT_SLA_INTERVAL_MS);
    expect(runOnce).toHaveBeenCalledTimes(2);
    service.onModuleDestroy();
  });
});
