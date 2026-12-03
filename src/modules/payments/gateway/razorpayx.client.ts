import { RazorpayHttp } from './razorpay-http';
import {
  CreatePayoutInput,
  FundAccountInput,
  PayoutGateway,
  RzpxContact,
  RzpxFundAccount,
  RzpxPayout,
} from './razorpay.types';

export class RazorpayXClient implements PayoutGateway {
  constructor(
    private readonly http: RazorpayHttp,
    private readonly accountNumber: string,
  ) {}

  createContact(i: { name: string; referenceId: string }): Promise<RzpxContact> {
    return this.http.post<RzpxContact>('/contacts', {
      name: i.name,
      type: 'vendor',
      reference_id: i.referenceId,
    });
  }

  createFundAccount(i: FundAccountInput): Promise<RzpxFundAccount> {
    const body =
      i.type === 'bank_account'
        ? {
            contact_id: i.contactId,
            account_type: 'bank_account',
            bank_account: { name: i.name, ifsc: i.ifsc, account_number: i.accountNumber },
          }
        : { contact_id: i.contactId, account_type: 'vpa', vpa: { address: i.vpa } };
    return this.http.post<RzpxFundAccount>('/fund_accounts', body);
  }

  createPayout(i: CreatePayoutInput, idempotencyKey: string): Promise<RzpxPayout> {
    return this.http.post<RzpxPayout>(
      '/payouts',
      {
        account_number: this.accountNumber,
        fund_account_id: i.fundAccountId,
        amount: i.amountPaise,
        currency: 'INR',
        mode: i.mode,
        purpose: 'payout',
        queue_if_low_balance: i.queueIfLowBalance ?? false,
        reference_id: i.referenceId,
        narration: i.narration,
      },
      // Same key on every retry => RazorpayX dedupes, so auto-retrying unknown outcomes is safe.
      { headers: { 'X-Payout-Idempotency': idempotencyKey }, retryable: true },
    );
  }

  fetchPayout(payoutId: string): Promise<RzpxPayout> {
    return this.http.get<RzpxPayout>(`/payouts/${encodeURIComponent(payoutId)}`);
  }

  async findPayoutByReference(referenceId: string): Promise<RzpxPayout | null> {
    const res = await this.http.get<{ items: RzpxPayout[] }>('/payouts', {
      account_number: this.accountNumber,
      reference_id: referenceId,
    });
    return res.items[0] ?? null;
  }
}
