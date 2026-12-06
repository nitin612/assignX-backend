import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { AdminPaymentsConfigController } from './admin-payments-config.controller';
import { BusinessConfigService } from './business-config.service';
import { LedgerService } from './ledger.service';
import { MoneyAuditService } from './money-audit.service';
import { OutboxService } from './outbox.service';

/** Shared money plumbing used by every payments sub-module (PAY-05). */
@Module({
  imports: [AuthModule],
  controllers: [AdminPaymentsConfigController],
  providers: [LedgerService, MoneyAuditService, OutboxService, BusinessConfigService],
  exports: [LedgerService, MoneyAuditService, OutboxService, BusinessConfigService],
})
export class LedgerModule {}
