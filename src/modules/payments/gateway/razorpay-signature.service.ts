import { Injectable } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'crypto';

/** Constant-time compare against a lowercase hex digest; false on any length/format mismatch. */
export function safeEqualHex(expectedHex: string, actual: unknown): boolean {
  if (
    typeof actual !== 'string' ||
    !/^[0-9a-f]+$/.test(actual) ||
    actual.length !== expectedHex.length
  ) {
    return false;
  }
  return timingSafeEqual(Buffer.from(expectedHex, 'hex'), Buffer.from(actual, 'hex'));
}

const hmacHex = (secret: string, data: string | Buffer) =>
  createHmac('sha256', secret).update(data).digest('hex');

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
