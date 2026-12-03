/** Narrow types for the Razorpay / RazorpayX fields Payments actually uses. All amounts are minor units. */

export type RazorpayCurrency = 'INR' | 'USD' | 'GBP' | 'AUD' | 'EUR' | 'AED' | 'CAD';

/** Provider failure, sanitised. Never carries credentials, headers or raw bodies. */
export class GatewayError extends Error {
  constructor(
    message: string,
    /** true = provider definitely rejected the request (nothing happened); false = outcome unknown (timeout/5xx/network). */
    readonly definite: boolean,
    /** Provider error code (e.g. BAD_REQUEST_ERROR) or one of GATEWAY_TIMEOUT / GATEWAY_NETWORK / GATEWAY_UNKNOWN. */
    readonly code: string,
    readonly httpStatus?: number,
  ) {
    super(message);
    this.name = 'GatewayError';
  }
}

export interface RzpOrder {
  id: string;
  amount: number;
  currency: RazorpayCurrency;
  receipt: string | null;
  status: 'created' | 'attempted' | 'paid';
  notes?: Record<string, string>;
}

export interface RzpPayment {
  id: string;
  order_id: string | null;
  status: 'created' | 'authorized' | 'captured' | 'refunded' | 'failed';
  amount: number;
  currency: RazorpayCurrency;
  amount_refunded: number;
  captured: boolean;
  method?: string;
  international?: boolean;
  fee?: number | null;
  tax?: number | null;
  /** Present for international payments when Razorpay converts to INR (Q10). */
  base_amount?: number | null;
  card?: { fingerprint?: string } | null;
  error_code?: string | null;
  error_reason?: string | null;
  created_at: number;
}

export interface RzpRefund {
  id: string;
  payment_id: string;
  amount: number;
  currency: RazorpayCurrency;
  receipt: string | null;
  status: 'pending' | 'processed' | 'failed';
  speed_processed?: string;
}

export interface RzpDispute {
  id: string;
  payment_id: string;
  amount: number;
  currency: RazorpayCurrency;
  status: string;
  reason_code?: string | null;
  respond_by?: number | null;
}

export interface RzpxContact {
  id: string;
  reference_id: string | null;
}

export interface RzpxFundAccount {
  id: string;
  contact_id: string;
  account_type: 'bank_account' | 'vpa';
  active: boolean;
}

export type RzpxPayoutMode = 'IMPS' | 'NEFT' | 'RTGS' | 'UPI';

export interface RzpxPayout {
  id: string;
  fund_account_id: string;
  amount: number;
  currency: 'INR';
  mode: RzpxPayoutMode;
  status:
    | 'queued'
    | 'pending'
    | 'processing'
    | 'processed'
    | 'cancelled'
    | 'rejected'
    | 'failed'
    | 'reversed';
  reference_id: string | null;
  utr: string | null;
  failure_reason?: string | null;
}

export interface CreateOrderInput {
  amountMinor: number;
  currency: RazorpayCurrency;
  /** Our payment_orders.id (<= 40 chars). */
  receipt: string;
  notes?: Record<string, string>;
}

export interface RefundInput {
  paymentId: string;
  amountMinor: number;
  /** Our refunds.id, used for lookup after an unknown outcome. */
  receipt: string;
  speed?: 'normal' | 'optimum';
  notes?: Record<string, string>;
}

export interface CreatePayoutInput {
  fundAccountId: string;
  amountPaise: number;
  mode: RzpxPayoutMode;
  /** Our payouts.id. */
  referenceId: string;
  narration?: string;
  queueIfLowBalance?: boolean;
}

export type FundAccountInput =
  | { contactId: string; type: 'bank_account'; name: string; ifsc: string; accountNumber: string }
  | { contactId: string; type: 'vpa'; vpa: string };

export interface PaymentGateway {
  createOrder(input: CreateOrderInput): Promise<RzpOrder>;
  fetchPayment(paymentId: string): Promise<RzpPayment>;
  capturePayment(
    paymentId: string,
    amountMinor: number,
    currency: RazorpayCurrency,
  ): Promise<RzpPayment>;
  refund(input: RefundInput): Promise<RzpRefund>;
  fetchRefund(refundId: string): Promise<RzpRefund>;
  findRefundByReceipt(paymentId: string, receipt: string): Promise<RzpRefund | null>;
  fetchDispute(disputeId: string): Promise<RzpDispute>;
}

export interface PayoutGateway {
  createContact(input: { name: string; referenceId: string }): Promise<RzpxContact>;
  createFundAccount(input: FundAccountInput): Promise<RzpxFundAccount>;
  /** `idempotencyKey` is sent as X-Payout-Idempotency; reuse the same key (payout id) on retry. */
  createPayout(input: CreatePayoutInput, idempotencyKey: string): Promise<RzpxPayout>;
  fetchPayout(payoutId: string): Promise<RzpxPayout>;
  findPayoutByReference(referenceId: string): Promise<RzpxPayout | null>;
}

export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY');
export const PAYOUT_GATEWAY = Symbol('PAYOUT_GATEWAY');
