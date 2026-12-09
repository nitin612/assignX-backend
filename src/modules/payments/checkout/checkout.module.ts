import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { CreditsModule } from '../credits/credits.module';
import { RazorpayGatewayModule } from '../gateway/razorpay-gateway.module';
import { LedgerModule } from '../ledger/ledger.module';
import { CheckoutController } from './checkout.controller';
import { CheckoutService } from './checkout.service';

/** Client payment summary and payment intent (PAY-07). */
@Module({
  imports: [AuthModule, LedgerModule, CreditsModule, RazorpayGatewayModule],
  controllers: [CheckoutController],
  providers: [CheckoutService],
  exports: [CheckoutService],
})
export class CheckoutModule {}
