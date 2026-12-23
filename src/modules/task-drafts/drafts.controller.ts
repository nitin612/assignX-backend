import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Patch,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { DraftAccessGuard } from './draft-access.guard';
import { DraftContext, DraftRequestContext } from './draft-context.decorator';
import { DraftsService } from './drafts.service';

/** Spec 3.14 / assumption A8: 20 new drafts per network address per hour. */
const START_LIMIT = { default: { limit: 20, ttl: 60 * 60 * 1000 } };

/**
 * The current person's draft (spec section 3). Sign-in is optional (DraftAccessGuard).
 * Bodies are checked by the task form rules (AD-3), not by class-validator, so every wrong
 * field comes back at once as { errors: [{ field, reason }] }.
 */
@Controller('task-drafts')
@UseGuards(DraftAccessGuard)
export class DraftsController {
  constructor(private readonly drafts: DraftsService) {}

  @Post()
  @Throttle(START_LIMIT)
  start(
    @DraftContext() ctx: DraftRequestContext,
    @Body() body: Record<string, unknown>,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.drafts.start(ctx, body, res);
  }

  @Get('current')
  current(@DraftContext() ctx: DraftRequestContext) {
    return this.drafts.getCurrent(ctx);
  }

  @Patch('current')
  change(
    @DraftContext() ctx: DraftRequestContext,
    @Body() body: Record<string, unknown>,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.drafts.change(ctx, body, res);
  }

  @Delete('current')
  @HttpCode(200)
  remove(@DraftContext() ctx: DraftRequestContext, @Res({ passthrough: true }) res: Response) {
    return this.drafts.remove(ctx, res);
  }
}
