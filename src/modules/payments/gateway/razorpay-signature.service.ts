import { Injectable } from '@nestjs/common';
import { hmacSha256Hex as hmacHex, safeEqualHex } from '../../../common/crypto/hmac.util';

@Injectable()
export class RazorpaySignatureService {
  /**
   * @param webhookSecrets current secret first; the previous one is accepted during rotation only
   * @param checkoutKeySecret Razorpay key secret (checkout signatures use it, not the webhook secret)
   */
  constructor(
    private readonly webhookSecrets: string[],
    private readonly checkoutKeySecret: string,
  ) {}

  /** HMAC-SHA256 of the RAW request body against each accepted webhook secret. */
  verifyWebhook(rawBody: Buffer | string, signature: unknown): boolean {
    let ok = false;
    for (const secret of this.webhookSecrets) {
      // No early exit: timing must not reveal which secret matched.
      ok = safeEqualHex(hmacHex(secret, rawBody), signature) || ok;
    }
    return ok;
  }

  /** Checkout success callback: HMAC(order_id + "|" + payment_id) with the key secret. */
  verifyCheckout(orderId: string, paymentId: string, signature: unknown): boolean {
    return safeEqualHex(hmacHex(this.checkoutKeySecret, `${orderId}|${paymentId}`), signature);
  }
}
