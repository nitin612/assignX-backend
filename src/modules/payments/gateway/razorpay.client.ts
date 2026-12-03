import { RazorpayHttp } from './razorpay-http';
import {
  CreateOrderInput,
  PaymentGateway,
  RazorpayCurrency,
  RefundInput,
  RzpDispute,
  RzpOrder,
  RzpPayment,
  RzpRefund,
} from './razorpay.types';

export class RazorpayClient implements PaymentGateway {
  constructor(private readonly http: RazorpayHttp) {}

  createOrder(i: CreateOrderInput): Promise<RzpOrder> {
    return this.http.post<RzpOrder>('/orders', {
      amount: i.amountMinor,
      currency: i.currency,
      receipt: i.receipt,
      notes: i.notes,
    });
  }

  fetchPayment(paymentId: string): Promise<RzpPayment> {
    return this.http.get<RzpPayment>(`/payments/${encodeURIComponent(paymentId)}`);
  }

  capturePayment(
    paymentId: string,
    amountMinor: number,
    currency: RazorpayCurrency,
  ): Promise<RzpPayment> {
    return this.http.post<RzpPayment>(`/payments/${encodeURIComponent(paymentId)}/capture`, {
      amount: amountMinor,
      currency,
    });
  }

  refund(i: RefundInput): Promise<RzpRefund> {
    // No idempotency header for refunds, so no auto-retry. Callers recover via findRefundByReceipt.
    return this.http.post<RzpRefund>(`/payments/${encodeURIComponent(i.paymentId)}/refund`, {
      amount: i.amountMinor,
      receipt: i.receipt,
      speed: i.speed ?? 'normal',
      notes: i.notes,
    });
  }

  fetchRefund(refundId: string): Promise<RzpRefund> {
    return this.http.get<RzpRefund>(`/refunds/${encodeURIComponent(refundId)}`);
  }

  async findRefundByReceipt(paymentId: string, receipt: string): Promise<RzpRefund | null> {
    const res = await this.http.get<{ items: RzpRefund[] }>(
      `/payments/${encodeURIComponent(paymentId)}/refunds`,
      { count: 100 },
    );
    return res.items.find((r) => r.receipt === receipt) ?? null;
  }

  fetchDispute(disputeId: string): Promise<RzpDispute> {
    return this.http.get<RzpDispute>(`/disputes/${encodeURIComponent(disputeId)}`);
  }
}
