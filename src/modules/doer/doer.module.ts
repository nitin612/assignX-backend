import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DoerController, DoerOnlyGuard } from './doer.controller';
import { DoerService } from './doer.service';

/** Doer-facing read API for the Dolancer app (docs/specs/doer-work.md). */
@Module({
  imports: [AuthModule],
  controllers: [DoerController],
  providers: [DoerService, DoerOnlyGuard],
})
export class DoerModule {}
