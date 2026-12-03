import { createHmac } from 'crypto';
import { RazorpayHttp } from './razorpay-http';
import { RazorpayClient } from './razorpay.client';
import { RazorpayXClient } from './razorpayx.client';
import { RazorpaySignatureService } from './razorpay-signature.service';
import { GatewayError } from './razorpay.types';
import { FakeRazorpayClient } from './testing/fake-razorpay.client';

const SECRET_KEY = 'super-secret-key-value';
const res = (status: number, body: unknown) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

function make(fetchFn: jest.Mock, timeoutMs = 50) {
  const http = new RazorpayHttp({
    baseUrl: 'https://api.test/v1',
    keyId: 'rzp_test_abc',
    keySecret: SECRET_KEY,
    timeoutMs,
    fetchFn: fetchFn as unknown as typeof fetch,
  });
  return { rzp: new RazorpayClient(http), rzpx: new RazorpayXClient(http, '2323230000') };
}

describe('Razorpay gateway', () => {
  it('createOrder posts amount/currency/receipt with Basic auth', async () => {
    const f = jest.fn().mockResolvedValue(res(200, { id: 'order_1' }));
    const { rzp } = make(f);
    await rzp.createOrder({ amountMinor: 500000, currency: 'INR', receipt: 'abc' });
    const [url, init] = f.mock.calls[0];
    expect(String(url)).toBe('https://api.test/v1/orders');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toMatchObject({ amount: 500000, currency: 'INR', receipt: 'abc' });
    expect(init.headers.Authorization).toBe(
      'Basic ' + Buffer.from(`rzp_test_abc:${SECRET_KEY}`).toString('base64'),
    );
  });

  it('maps 4xx to a definite error and never retries', async () => {
    const f = jest
      .fn()
      .mockResolvedValue(res(400, { error: { code: 'BAD_REQUEST_ERROR', description: 'nope' } }));
    const { rzp } = make(f);
    const err: GatewayError = await rzp.fetchPayment('pay_1').catch((e) => e);
    expect(err).toBeInstanceOf(GatewayError);
    expect(err).toMatchObject({ definite: true, code: 'BAD_REQUEST_ERROR', httpStatus: 400 });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('maps 5xx to an indefinite error; POST without idempotency key is not retried', async () => {
    const f = jest.fn().mockResolvedValue(res(502, {}));
    const { rzp } = make(f);
    const err: GatewayError = await rzp
      .refund({ paymentId: 'pay_1', amountMinor: 100, receipt: 'r1' })
      .catch((e) => e);
    expect(err).toMatchObject({ definite: false, code: 'GATEWAY_UNKNOWN' });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('retries GETs on unknown outcomes then succeeds', async () => {
    const f = jest
      .fn()
      .mockResolvedValueOnce(res(503, {}))
      .mockResolvedValueOnce(res(200, { id: 'pay_1' }));
    const { rzp } = make(f);
    await expect(rzp.fetchPayment('pay_1')).resolves.toEqual({ id: 'pay_1' });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('times out as an indefinite GATEWAY_TIMEOUT', async () => {
    const f = jest.fn(
      (_u: unknown, init: RequestInit) =>
        new Promise((_r, rej) =>
          init.signal!.addEventListener('abort', () =>
            rej(Object.assign(new Error('aborted'), { name: 'AbortError' })),
          ),
        ),
    );
    const { rzp } = make(f as unknown as jest.Mock, 10);
    const err: GatewayError = await rzp
      .createOrder({ amountMinor: 1, currency: 'INR', receipt: 'x' })
      .catch((e) => e);
    expect(err).toMatchObject({ definite: false, code: 'GATEWAY_TIMEOUT' });
  });

  it('network failure is indefinite and never leaks credentials', async () => {
    const f = jest.fn().mockRejectedValue(new Error(`connect failed Basic ${SECRET_KEY}`));
    const { rzp } = make(f);
    const err: GatewayError = await rzp
      .refund({ paymentId: 'pay_1', amountMinor: 1, receipt: 'r' })
      .catch((e) => e);
    expect(err).toMatchObject({ definite: false, code: 'GATEWAY_NETWORK' });
    expect(JSON.stringify([err.message, err.stack, err.code])).not.toContain(SECRET_KEY);
    expect(err.message).not.toContain('rzp_test_abc');
  });

  it('provider error text is not echoed (could contain PII)', async () => {
    const f = jest
      .fn()
      .mockResolvedValue(res(400, { error: { code: 'BAD_REQUEST_ERROR', description: 'john@x.com' } }));
    const { rzp } = make(f);
    const err: GatewayError = await rzp.fetchPayment('pay_1').catch((e) => e);
    expect(err.message).not.toContain('john@x.com');
  });

  it('findRefundByReceipt matches on receipt', async () => {
    const f = jest.fn().mockResolvedValue(
      res(200, { items: [{ id: 'rfnd_1', receipt: 'a' }, { id: 'rfnd_2', receipt: 'b' }] }),
    );
    const { rzp } = make(f);
    expect((await rzp.findRefundByReceipt('pay_1', 'b'))?.id).toBe('rfnd_2');
    expect(await rzp.findRefundByReceipt('pay_1', 'zzz')).toBeNull();
  });

  it('encodes ids into the path', async () => {
    const f = jest.fn().mockResolvedValue(res(200, {}));
    const { rzp } = make(f);
    await rzp.fetchPayment('../orders');
    expect(String(f.mock.calls[0][0])).toBe('https://api.test/v1/payments/..%2Forders');
  });

  it('non-JSON success body is an indefinite error', async () => {
    const f = jest
      .fn()
      .mockResolvedValue({ ok: true, status: 200, json: async () => Promise.reject(new Error('x')) });
    const { rzp } = make(f);
    await expect(rzp.fetchPayment('pay_1')).rejects.toMatchObject({ definite: false });
  });
});

describe('RazorpayX gateway', () => {
  it('createPayout sends X-Payout-Idempotency and retries unknown outcomes with the SAME key', async () => {
    const f = jest
      .fn()
      .mockResolvedValueOnce(res(500, {}))
      .mockResolvedValueOnce(res(200, { id: 'pout_1' }));
    const { rzpx } = make(f);
    await rzpx.createPayout(
      { fundAccountId: 'fa_1', amountPaise: 900000, mode: 'IMPS', referenceId: 'pay-id' },
      'pay-id',
    );
    expect(f).toHaveBeenCalledTimes(2);
    for (const [, init] of f.mock.calls) {
      expect(init.headers['X-Payout-Idempotency']).toBe('pay-id');
    }
    const body = JSON.parse(f.mock.calls[0][1].body);
    expect(body).toMatchObject({ account_number: '2323230000', amount: 900000, currency: 'INR', reference_id: 'pay-id' });
  });

  it('does not retry a definite payout rejection', async () => {
    const f = jest.fn().mockResolvedValue(res(400, { error: { code: 'BAD_REQUEST_ERROR' } }));
    const { rzpx } = make(f);
    await expect(
      rzpx.createPayout({ fundAccountId: 'fa', amountPaise: 1, mode: 'UPI', referenceId: 'r' }, 'k'),
    ).rejects.toMatchObject({ definite: true });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('builds bank and vpa fund accounts', async () => {
    const f = jest.fn().mockResolvedValue(res(200, { id: 'fa_1' }));
    const { rzpx } = make(f);
    await rzpx.createFundAccount({ contactId: 'c', type: 'bank_account', name: 'A', ifsc: 'HDFC0001', accountNumber: '123' });
    await rzpx.createFundAccount({ contactId: 'c', type: 'vpa', vpa: 'a@upi' });
    expect(JSON.parse(f.mock.calls[0][1].body).bank_account).toEqual({ name: 'A', ifsc: 'HDFC0001', account_number: '123' });
    expect(JSON.parse(f.mock.calls[1][1].body).vpa).toEqual({ address: 'a@upi' });
  });

  it('createContact and fetch/find payout', async () => {
    const f = jest
      .fn()
      .mockResolvedValueOnce(res(200, { id: 'cont_1' }))
      .mockResolvedValueOnce(res(200, { id: 'pout_1' }))
      .mockResolvedValueOnce(res(200, { items: [{ id: 'pout_2' }] }))
      .mockResolvedValueOnce(res(200, { items: [] }));
    const { rzpx } = make(f);
    await rzpx.createContact({ name: 'A', referenceId: 'u1' });
    await rzpx.fetchPayout('pout_1');
    expect((await rzpx.findPayoutByReference('ref'))?.id).toBe('pout_2');
    expect(await rzpx.findPayoutByReference('none')).toBeNull();
    expect(String(f.mock.calls[2][0])).toContain('reference_id=ref');
  });
});

describe('RazorpaySignatureService', () => {
  const hex = (secret: string, data: string) => createHmac('sha256', secret).update(data).digest('hex');
  const svc = new RazorpaySignatureService(['current', 'previous'], 'keysecret');
  const body = '{"event":"payment.captured"}';

  it('accepts a valid webhook signature (string or Buffer)', () => {
    expect(svc.verifyWebhook(body, hex('current', body))).toBe(true);
    expect(svc.verifyWebhook(Buffer.from(body), hex('current', body))).toBe(true);
  });

  it('accepts the previous secret during rotation, rejects unknown ones', () => {
    expect(svc.verifyWebhook(body, hex('previous', body))).toBe(true);
    expect(svc.verifyWebhook(body, hex('other', body))).toBe(false);
  });

  it('rejects tampered body, wrong length, uppercase hex, non-hex and non-strings', () => {
    const sig = hex('current', body);
    expect(svc.verifyWebhook(body + ' ', sig)).toBe(false);
    expect(svc.verifyWebhook(body, sig.slice(0, -2))).toBe(false);
    expect(svc.verifyWebhook(body, sig + 'ab')).toBe(false);
    expect(svc.verifyWebhook(body, sig.toUpperCase())).toBe(false);
    expect(svc.verifyWebhook(body, 'z'.repeat(64))).toBe(false);
    expect(svc.verifyWebhook(body, undefined)).toBe(false);
    expect(svc.verifyWebhook(body, ['x'])).toBe(false);
    expect(svc.verifyWebhook(body, '')).toBe(false);
  });

  it('verifyCheckout uses key secret over order|payment', () => {
    const sig = hex('keysecret', 'order_1|pay_1');
    expect(svc.verifyCheckout('order_1', 'pay_1', sig)).toBe(true);
    expect(svc.verifyCheckout('order_1', 'pay_2', sig)).toBe(false);
    expect(svc.verifyCheckout('order_1', 'pay_1', hex('current', 'order_1|pay_1'))).toBe(false);
    expect(svc.verifyCheckout('order_1', 'pay_1', sig.toUpperCase())).toBe(false);
  });
});

describe('FakeRazorpayClient', () => {
  it('dedupes payouts by idempotency key and simulates failures', async () => {
    const fake = new FakeRazorpayClient();
    const input = { fundAccountId: 'fa', amountPaise: 10, mode: 'IMPS' as const, referenceId: 'r' };
    const a = await fake.createPayout(input, 'k');
    expect((await fake.createPayout(input, 'k')).id).toBe(a.id);
    expect((await fake.findPayoutByReference('r'))?.id).toBe(a.id);
    fake.failNext = new GatewayError('x', false, 'GATEWAY_TIMEOUT');
    await expect(fake.createOrder({ amountMinor: 1, currency: 'INR', receipt: 'r' })).rejects.toThrow();
    const o = await fake.createOrder({ amountMinor: 1, currency: 'INR', receipt: 'r' });
    expect(o.id).toMatch(/^order_/);
  });

  it('captures and refunds a seeded payment', async () => {
    const fake = new FakeRazorpayClient();
    fake.payments.set('pay_1', { id: 'pay_1', order_id: 'o', status: 'authorized', amount: 100, currency: 'INR', amount_refunded: 0, captured: false, created_at: 1 });
    expect((await fake.capturePayment('pay_1', 100, 'INR')).status).toBe('captured');
    await expect(fake.capturePayment('pay_1', 5, 'INR')).rejects.toThrow();
    const r = await fake.refund({ paymentId: 'pay_1', amountMinor: 100, receipt: 'rc' });
    expect((await fake.findRefundByReceipt('pay_1', 'rc'))?.id).toBe(r.id);
    expect((await fake.fetchRefund(r.id)).id).toBe(r.id);
  });
});
