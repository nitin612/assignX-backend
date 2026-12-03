import {
  CreateOrderInput,
  CreatePayoutInput,
  FundAccountInput,
  GatewayError,
  PaymentGateway,
  PayoutGateway,
  RazorpayCurrency,
  RefundInput,
  RzpDispute,
  RzpOrder,
  RzpPayment,
  RzpRefund,
  RzpxContact,
  RzpxFundAccount,
  RzpxPayout,
} from '../razorpay.types';

const notFound = () =>
  new GatewayError('Payment provider error (BAD_REQUEST_ERROR)', true, 'BAD_REQUEST_ERROR', 400);

/** In-memory gateway for tests. Set `failNext` to simulate one provider error. */
export class FakeRazorpayClient implements PaymentGateway, PayoutGateway {
  orders = new Map<string, RzpOrder>();
  payments = new Map<string, RzpPayment>();
  refunds = new Map<string, RzpRefund>();
  disputes = new Map<string, RzpDispute>();
  payouts = new Map<string, RzpxPayout>();
  private payoutByKey = new Map<string, RzpxPayout>();
  private seq = 0;
  failNext?: GatewayError;

  private id(prefix: string) {
    return `${prefix}_fake${String(++this.seq).padStart(6, '0')}`;
  }

  private maybeFail() {
    if (this.failNext) {
      const e = this.failNext;
      this.failNext = undefined;
      throw e;
    }
  }

  async createOrder(i: CreateOrderInput): Promise<RzpOrder> {
    this.maybeFail();
    const o: RzpOrder = {
      id: this.id('order'),
      amount: i.amountMinor,
      currency: i.currency,
      receipt: i.receipt,
      status: 'created',
      notes: i.notes,
    };
    this.orders.set(o.id, o);
    return o;
  }

  async fetchPayment(id: string): Promise<RzpPayment> {
    this.maybeFail();
    const p = this.payments.get(id);
    if (!p) throw notFound();
    return p;
  }

  async capturePayment(id: string, amount: number, currency: RazorpayCurrency): Promise<RzpPayment> {
    const p = await this.fetchPayment(id);
    if (p.amount !== amount || p.currency !== currency) throw notFound();
    const captured = { ...p, status: 'captured' as const, captured: true };
    this.payments.set(id, captured);
    return captured;
  }

  async refund(i: RefundInput): Promise<RzpRefund> {
    this.maybeFail();
    const r: RzpRefund = {
      id: this.id('rfnd'),
      payment_id: i.paymentId,
      amount: i.amountMinor,
      currency: this.payments.get(i.paymentId)?.currency ?? 'INR',
      receipt: i.receipt,
      status: 'pending',
    };
    this.refunds.set(r.id, r);
    return r;
  }

  async fetchRefund(id: string): Promise<RzpRefund> {
    this.maybeFail();
    const r = this.refunds.get(id);
    if (!r) throw notFound();
    return r;
  }

  async findRefundByReceipt(paymentId: string, receipt: string): Promise<RzpRefund | null> {
    this.maybeFail();
    return (
      [...this.refunds.values()].find((r) => r.payment_id === paymentId && r.receipt === receipt) ??
      null
    );
  }

  async fetchDispute(id: string): Promise<RzpDispute> {
    this.maybeFail();
    const d = this.disputes.get(id);
    if (!d) throw notFound();
    return d;
  }

  async createContact(i: { name: string; referenceId: string }): Promise<RzpxContact> {
    this.maybeFail();
    return { id: this.id('cont'), reference_id: i.referenceId };
  }

  async createFundAccount(i: FundAccountInput): Promise<RzpxFundAccount> {
    this.maybeFail();
    return { id: this.id('fa'), contact_id: i.contactId, account_type: i.type, active: true };
  }

  async createPayout(i: CreatePayoutInput, idempotencyKey: string): Promise<RzpxPayout> {
    this.maybeFail();
    const existing = this.payoutByKey.get(idempotencyKey);
    if (existing) return existing;
    const p: RzpxPayout = {
      id: this.id('pout'),
      fund_account_id: i.fundAccountId,
      amount: i.amountPaise,
      currency: 'INR',
      mode: i.mode,
      status: 'processing',
      reference_id: i.referenceId,
      utr: null,
    };
    this.payouts.set(p.id, p);
    this.payoutByKey.set(idempotencyKey, p);
    return p;
  }

  async fetchPayout(id: string): Promise<RzpxPayout> {
    this.maybeFail();
    const p = this.payouts.get(id);
    if (!p) throw notFound();
    return p;
  }

  async findPayoutByReference(referenceId: string): Promise<RzpxPayout | null> {
    this.maybeFail();
    return [...this.payouts.values()].find((p) => p.reference_id === referenceId) ?? null;
  }
}
