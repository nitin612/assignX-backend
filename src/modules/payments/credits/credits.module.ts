import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { CreditsController } from './credits.controller';
import { CreditsService } from './credits.service';

/** Client credits: balance read model, holds and releases (PAY-06). */
@Module({
  imports: [AuthModule],
  controllers: [CreditsController],
  providers: [CreditsService],
  exports: [CreditsService],
})
export class CreditsModule {}
