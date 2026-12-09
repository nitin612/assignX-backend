import { toClientOrderResponse, toClientPaymentSummary } from './client-payment.mapper';

const project = {
  id: 'p1',
  status: 'AWAITING_PAYMENT',
  quoteAmountMinor: 1_250_000,
  quoteCurrency: 'INR',
  quoteAmountInrPaise: 1_250_000,
  quoteExpiresAt: new Date('2026-12-20T10:00:00Z'),
  quoteNote: 'Includes two revisions',
};

describe('toClientPaymentSummary', () => {
  it('matches the spec §8.1 example: balance below the cap', () => {
    expect(toClientPaymentSummary(project, 50_000, 3_000)).toEqual({
      projectId: 'p1',
      status: 'AWAITING_PAYMENT',
      quote: {
        amountMinor: 1_250_000,
        currency: 'INR',
        expiresAt: '2026-12-20T10:00:00.000Z',
        note: 'Includes two revisions',
      },
      credits: { balancePaise: 50_000, maxApplicableMinor: 375_000, applicableMinor: 50_000 },
      payableMinor: { withCredits: 1_200_000, withoutCredits: 1_250_000 },
    });
  });

  it('caps applicable credits at the admin-set cap', () => {
    const s = toClientPaymentSummary(project, 9_000_000, 2_000);
    expect(s.credits).toEqual({
      balancePaise: 9_000_000,
      maxApplicableMinor: 250_000,
      applicableMinor: 250_000,
    });
    expect(s.payableMinor?.withCredits).toBe(1_000_000);
  });

  it('converts credits for a foreign-currency quote', () => {
    const usd = {
      ...project,
      quoteAmountMinor: 10_000,
      quoteCurrency: 'USD',
      quoteAmountInrPaise: 850_000,
    };
    const s = toClientPaymentSummary(usd, 200_000, 3_000);
    expect(s.credits).toMatchObject({ maxApplicableMinor: 3_000, applicableMinor: 2_352 });
    expect(s.payableMinor).toEqual({ withCredits: 7_648, withoutCredits: 10_000 });
  });

  it('returns nulls and zero credits when there is no quote yet', () => {
    const s = toClientPaymentSummary(
      {
        ...project,
        quoteAmountMinor: null,
        quoteCurrency: null,
        quoteAmountInrPaise: null,
        quoteExpiresAt: null,
      },
      500,
      3_000,
    );
    expect(s.quote).toBeNull();
    expect(s.payableMinor).toBeNull();
    expect(s.credits).toEqual({ balancePaise: 500, maxApplicableMinor: 0, applicableMinor: 0 });
  });

  it('never exposes internal fields (AC-02)', () => {
    const leaky = {
      ...project,
      expectedDoerCostInr: 999,
      marginInr: 777,
      supervisorId: 'sup-1',
      qqdId: 'qqd-1',
    };
    const json = JSON.stringify(toClientPaymentSummary(leaky, 100, 3_000));
    expect(json).not.toMatch(/expectedDoerCost|marginInr|supervisor|qqd|quoteAmountInr|999|777/);
  });
});

describe('toClientOrderResponse', () => {
  it('returns only the allowlisted fields', () => {
    const order = {
      id: 'o1',
      razorpayOrderId: 'order_X',
      payableMinor: 1_200_000,
      currency: 'INR',
      creditsAppliedMinor: 50_000,
      creditsAppliedPaise: 50_000,
      quoteAmountInrPaise: 1_250_000,
      idempotencyKey: 'secret-key',
      businessGstin: '29AAGCB7383J1Z4',
      clientId: 'c1',
    };
    const out = toClientOrderResponse(order, 'AX-1', 'rzp_test_key');
    expect(out).toEqual({
      razorpayOrderId: 'order_X',
      keyId: 'rzp_test_key',
      amountMinor: 1_200_000,
      currency: 'INR',
      creditsAppliedMinor: 50_000,
      projectCode: 'AX-1',
    });
  });
});
