import { CallHandler, ExecutionContext, Logger } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { LoggingInterceptor, redactUrl } from './logging.interceptor';

describe('LoggingInterceptor', () => {
  it('hides token values in logged URLs and keeps the rest', () => {
    expect(redactUrl('/api/v1/task-drafts/files/download?token=eyJ.abc.def')).toBe(
      '/api/v1/task-drafts/files/download?token=***',
    );
    expect(redactUrl('/x?a=1&TOKEN=secret&b=2')).toBe('/x?a=1&TOKEN=***&b=2');
    expect(redactUrl('/x?access_token=s&signature=t#frag')).toBe(
      '/x?access_token=***&signature=***#frag',
    );
    expect(redactUrl('/api/v1/health?verbose=1')).toBe('/api/v1/health?verbose=1');
  });

  function context(url: string): ExecutionContext {
    const request = { method: 'GET', url, headers: {} };
    const response = { statusCode: 200, setHeader: jest.fn() };
    return {
      switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }),
    } as unknown as ExecutionContext;
  }

  it('never writes a download token to the log, on success or on error', (done) => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const interceptor = new LoggingInterceptor();
    const url = '/api/v1/task-drafts/files/download?token=eyJsecret.part.sig';
    interceptor.intercept(context(url), { handle: () => of('ok') } as CallHandler).subscribe(() => {
      interceptor
        .intercept(context(url), { handle: () => throwError(() => new Error('x')) } as CallHandler)
        .subscribe({
          error: () => {
            const written = [...log.mock.calls, ...warn.mock.calls].map((c) => String(c[0]));
            expect(written).toHaveLength(2);
            for (const line of written) {
              expect(line).toContain('token=***');
              expect(line).not.toContain('eyJsecret');
            }
            log.mockRestore();
            warn.mockRestore();
            done();
          },
        });
    });
  });
});
