import {
  applyDecorators,
  BadRequestException,
  createParamDecorator,
  ExecutionContext,
} from '@nestjs/common';
import { ApiHeader } from '@nestjs/swagger';

export const IDEMPOTENCY_KEY_HEADER = 'idempotency-key';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Returns the key lowercased, or throws 400 unless it is a UUID v4. */
export function parseIdempotencyKey(raw: unknown): string {
  const value = Array.isArray(raw) ? undefined : raw;
  if (typeof value !== 'string' || !UUID_V4.test(value.trim())) {
    throw new BadRequestException('Idempotency-Key header must be a UUID v4');
  }
  return value.trim().toLowerCase();
}

/**
 * Reads the required `Idempotency-Key` header (spec §8, PAY-07/14/20).
 *
 * The client generates one UUID v4 per logical action (e.g. one click on "Pay") and sends the
 * same key on every retry of that action. The server stores it with the result, so a retried
 * or double-clicked request returns the first result instead of doing the work again.
 *
 *   @Post('projects/:id/payment-intent')
 *   create(@IdempotencyKey() key: string) { … }
 *
 * Pair it with `@ApiIdempotencyKeyHeader()` on the route so Swagger documents the header.
 */
export const IdempotencyKey = createParamDecorator((_data: unknown, ctx: ExecutionContext) => {
  const request = ctx.switchToHttp().getRequest<{ headers: Record<string, unknown> }>();
  return parseIdempotencyKey(request.headers[IDEMPOTENCY_KEY_HEADER]);
});

/** Swagger docs for the required Idempotency-Key header. Put it on every route using @IdempotencyKey(). */
export const ApiIdempotencyKeyHeader = () =>
  applyDecorators(
    ApiHeader({
      name: 'Idempotency-Key',
      required: true,
      schema: { type: 'string', format: 'uuid', example: '3f2504e0-4f89-41d3-9a0c-0305e82c3301' },
      description:
        'A new UUID v4 per user action (e.g. one per click on "Pay"), generated in the browser with ' +
        '`crypto.randomUUID()`. Send the SAME key again when retrying that action after a timeout or ' +
        'network error: the server then returns the first result instead of doing the work twice. ' +
        'Generate a NEW key for a new action. Missing or not a UUID v4 → 400.',
    }),
  );
