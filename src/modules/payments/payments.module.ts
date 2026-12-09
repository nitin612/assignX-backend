import { Module } from '@nestjs/common';
import { RazorpayGatewayModule } from './gateway/razorpay-gateway.module';
import { CreditsModule } from './credits/credits.module';
import { LedgerModule } from './ledger/ledger.module';

/**
 * Umbrella module for the payments workstream (spec §4). Each PAY task adds its sub-module here.
 */
@Module({
  imports: [RazorpayGatewayModule, LedgerModule, CreditsModule],
  exports: [RazorpayGatewayModule, LedgerModule, CreditsModule],
})
export class PaymentsModule {}
