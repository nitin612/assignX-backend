import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RazorpayHttp } from './razorpay-http';
import { RazorpayClient } from './razorpay.client';
import { RazorpayXClient } from './razorpayx.client';
import { RazorpaySignatureService } from './razorpay-signature.service';
import { PAYMENT_GATEWAY, PAYOUT_GATEWAY } from './razorpay.types';

const BASE_URL = 'https://api.razorpay.com/v1';

@Module({
  providers: [
    {
      provide: PAYMENT_GATEWAY,
      inject: [ConfigService],
      useFactory: (c: ConfigService) =>
        new RazorpayClient(
          new RazorpayHttp({
            baseUrl: BASE_URL,
            keyId: c.getOrThrow('razorpay.keyId'),
            keySecret: c.getOrThrow('razorpay.keySecret'),
          }),
        ),
    },
    {
      provide: PAYOUT_GATEWAY,
      inject: [ConfigService],
      // RazorpayX is optional until payouts go live (PAY-17+); null means "not configured".
      useFactory: (c: ConfigService) => {
        const x = c.get('razorpayx');
        if (!x?.keyId || !x?.keySecret || !x?.accountNumber) return null;
        return new RazorpayXClient(
          new RazorpayHttp({ baseUrl: BASE_URL, keyId: x.keyId, keySecret: x.keySecret }),
          x.accountNumber,
        );
      },
    },
    {
      provide: RazorpaySignatureService,
      inject: [ConfigService],
      useFactory: (c: ConfigService) =>
        new RazorpaySignatureService(
          c.getOrThrow('razorpay.webhookSecrets'),
          c.getOrThrow('razorpay.keySecret'),
        ),
    },
  ],
  exports: [PAYMENT_GATEWAY, PAYOUT_GATEWAY, RazorpaySignatureService],
})
export class RazorpayGatewayModule {}
