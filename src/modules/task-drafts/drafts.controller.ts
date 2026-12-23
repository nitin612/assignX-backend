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
import {
  ApiBearerAuth,
  ApiBody,
  ApiCookieAuth,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { DraftAccessGuard } from './draft-access.guard';
import { DraftContext, DraftRequestContext } from './draft-context.decorator';
import { DRAFT_COOKIE_NAME } from './draft-identity.service';
import { DraftsService } from './drafts.service';
import {
  CHANGE_DRAFT_BODY,
  DRAFT_SCHEMA,
  FIELD_ERRORS_SCHEMA,
  START_DRAFT_BODY,
} from './dto/draft.swagger';

/** Spec 3.14 / assumption A8: 20 new drafts per network address per hour. */
const START_LIMIT = { default: { limit: 20, ttl: 60 * 60 * 1000 } };

/**
 * The current person's draft (spec section 3). Sign-in is optional (DraftAccessGuard).
 * Bodies are checked by the task form rules (AD-3), not by class-validator, so every wrong
 * field comes back at once as { errors: [{ field, reason }] }.
 */
@ApiTags('Task drafts')
@ApiBearerAuth()
@ApiCookieAuth(DRAFT_COOKIE_NAME)
@ApiResponse({ status: 403, description: 'Signed in, but not a client ("access denied")' })
@Controller('task-drafts')
@UseGuards(DraftAccessGuard)
export class DraftsController {
  constructor(private readonly drafts: DraftsService) {}

  @Post()
  @Throttle(START_LIMIT)
  @ApiOperation({
    summary: 'Start a new draft (visitor or signed-in client)',
    description: `Replaces the person's unfinished draft and its files. Sets the ${DRAFT_COOKIE_NAME} cookie (httpOnly, 7 days).`,
  })
  @ApiBody({ schema: START_DRAFT_BODY })
  @ApiResponse({ status: 201, description: 'Draft started', schema: DRAFT_SCHEMA })
  @ApiResponse({
    status: 400,
    description: 'Wrong fields, all listed',
    schema: FIELD_ERRORS_SCHEMA,
  })
  @ApiResponse({
    status: 429,
    description: 'More than 20 new drafts from this network address in an hour',
  })
  @ApiResponse({ status: 500, description: '"save failed": nothing was saved' })
  start(
    @DraftContext() ctx: DraftRequestContext,
    @Body() body: Record<string, unknown>,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.drafts.start(ctx, body, res);
  }

  @Get('current')
  @ApiOperation({
    summary: "Open the current person's draft",
    description: 'Not counted as a change: nothing is saved and the cookie is not refreshed.',
  })
  @ApiOkResponse({
    description: '{ draft: null } when there is no unfinished draft',
    schema: { type: 'object', properties: { draft: { ...DRAFT_SCHEMA, nullable: true } } },
  })
  current(@DraftContext() ctx: DraftRequestContext) {
    return this.drafts.getCurrent(ctx);
  }

  @Patch('current')
  @ApiOperation({
    summary: 'Save changes to the current draft',
    description: 'All or nothing. Refreshes the cookie for another 7 days.',
  })
  @ApiBody({ schema: CHANGE_DRAFT_BODY })
  @ApiOkResponse({ description: 'The saved draft', schema: DRAFT_SCHEMA })
  @ApiResponse({
    status: 400,
    description: 'Wrong fields, all listed; nothing saved',
    schema: FIELD_ERRORS_SCHEMA,
  })
  @ApiResponse({ status: 404, description: '"draft not found"' })
  @ApiResponse({ status: 409, description: '"this draft has already been submitted"' })
  @ApiResponse({ status: 500, description: '"save failed": the last saved version is unchanged' })
  change(
    @DraftContext() ctx: DraftRequestContext,
    @Body() body: Record<string, unknown>,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.drafts.change(ctx, body, res);
  }

  @Delete('current')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Delete the current draft and its files',
    description: `Clears the ${DRAFT_COOKIE_NAME} cookie.`,
  })
  @ApiOkResponse({
    schema: { type: 'object', properties: { deleted: { type: 'boolean', example: true } } },
  })
  @ApiResponse({ status: 404, description: '"draft not found"' })
  @ApiResponse({ status: 409, description: '"this draft has already been submitted"' })
  remove(@DraftContext() ctx: DraftRequestContext, @Res({ passthrough: true }) res: Response) {
    return this.drafts.remove(ctx, res);
  }
}
