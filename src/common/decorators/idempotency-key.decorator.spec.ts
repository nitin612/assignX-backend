import { BadRequestException, ExecutionContext } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import {
  ApiIdempotencyKeyHeader,
  IdempotencyKey,
  parseIdempotencyKey,
} from './idempotency-key.decorator';

describe('parseIdempotencyKey', () => {
  it('accepts a UUID v4 and lowercases it', () => {
    expect(parseIdempotencyKey(' 3F2504E0-4F89-41D3-9A0C-0305E82C3301 ')).toBe(
      '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
    );
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['not a uuid', 'pay-123'],
    ['uuid v1', 'a8098c1a-f86e-11da-bd1a-00112444be1e'],
    ['bad variant', '3f2504e0-4f89-41d3-ca0c-0305e82c3301'],
    ['repeated header', ['3f2504e0-4f89-41d3-9a0c-0305e82c3301']],
    ['number', 42],
  ])('rejects %s with 400', (_label, raw) => {
    expect(() => parseIdempotencyKey(raw)).toThrow(BadRequestException);
  });
});

describe('@IdempotencyKey()', () => {
  // Pull the factory Nest registers for the decorator, then call it like Nest would.
  function factory() {
    class Probe {
      handler(@IdempotencyKey() _key: string) {}
    }
    const meta = Reflect.getMetadata(ROUTE_ARGS_METADATA, Probe, 'handler');
    return (Object.values(meta)[0] as { factory: (d: unknown, c: ExecutionContext) => string })
      .factory;
  }

  const ctx = (headers: Record<string, unknown>) =>
    ({ switchToHttp: () => ({ getRequest: () => ({ headers }) }) }) as unknown as ExecutionContext;

  it('reads the idempotency-key header', () => {
    const key = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
    expect(factory()(undefined, ctx({ 'idempotency-key': key }))).toBe(key);
  });

  it('throws 400 when the header is missing', () => {
    expect(() => factory()(undefined, ctx({}))).toThrow('Idempotency-Key header must be a UUID v4');
  });
});

describe('@ApiIdempotencyKeyHeader()', () => {
  it('documents the header as a required UUID', () => {
    class Probe {
      @ApiIdempotencyKeyHeader()
      handler() {}
    }
    const params = Reflect.getMetadata('swagger/apiParameters', Probe.prototype.handler);
    expect(params).toEqual([
      expect.objectContaining({ in: 'header', name: 'Idempotency-Key', required: true }),
    ]);
  });
});
