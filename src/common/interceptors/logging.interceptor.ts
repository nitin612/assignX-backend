import { Injectable, NestInterceptor, ExecutionContext, CallHandler, Logger } from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { Request, Response } from 'express';
import { v4 as uuidv4 } from 'uuid';

/**
 * Query values that never reach the logs: ones that open something on their own (e.g. a file
 * download link), and `q`, the text a client searches for (work spec 9.4).
 */
const SECRET_QUERY = new Set(['token', 'access_token', 'signature', 'q']);
const QUERY_PAIR = /([?&])([^=&#]*)=[^&#]*/g;

export function redactUrl(url: string): string {
  return url.replace(QUERY_PAIR, (pair: string, start: string, name: string) =>
    SECRET_QUERY.has(queryName(name)) ? `${start}${name}=***` : pair,
  );
}

/** The plain name of a query value: `%71` and `q[0]` are both `q`. */
function queryName(raw: string): string {
  let name = raw;
  try {
    name = decodeURIComponent(raw);
  } catch {
    // Not valid encoding: compare it as it was sent.
  }
  return name.replace(/\[.*$/, '').toLowerCase();
}

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const ctx = context.switchToHttp();
    const request = ctx.getRequest<Request>();
    const response = ctx.getResponse<Response>();

    // Assign request ID if not present
    const requestId = (request.headers['x-request-id'] as string) || uuidv4();
    request.headers['x-request-id'] = requestId;
    response.setHeader('x-request-id', requestId);

    const { method } = request;
    const url = redactUrl(request.url);
    const startTime = Date.now();

    return next.handle().pipe(
      tap({
        next: () => {
          const duration = Date.now() - startTime;
          this.logger.log(`${method} ${url} ${response.statusCode} - ${duration}ms [${requestId}]`);
        },
        error: () => {
          const duration = Date.now() - startTime;
          this.logger.warn(
            `${method} ${url} ${response.statusCode || 500} - ${duration}ms [${requestId}]`,
          );
        },
      }),
    );
  }
}
