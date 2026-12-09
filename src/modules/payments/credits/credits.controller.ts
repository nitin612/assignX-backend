import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { ApiErrorResponseDto } from '../../../common/dto/api-error-response.dto';
import { CurrentUser, JwtPayload } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { CreditsService } from './credits.service';
import { CreditsOverviewDto } from './dto/credits-overview.dto';
import { CreditsQueryDto } from './dto/credits-query.dto';

@ApiTags('Credits')
@ApiBearerAuth()
@Controller('credits')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.CLIENT)
@ApiUnauthorizedResponse({
  type: ApiErrorResponseDto,
  description: 'No `Authorization: Bearer <token>` header, or the token is invalid/expired.',
})
@ApiForbiddenResponse({
  type: ApiErrorResponseDto,
  description: 'Logged in, but not a client. Only show the Credits screen to clients.',
})
@ApiTooManyRequestsResponse({
  type: ApiErrorResponseDto,
  description: 'Rate limited. Wait `retryAfter` seconds.',
})
export class CreditsController {
  constructor(private readonly credits: CreditsService) {}

  @Get()
  @ApiOperation({
    summary: 'My credits: balance, referral code and history',
    description: [
      '**Who:** CLIENT. **Used by:** Client dashboard → Credits screen (and the credits line on checkout).',
      '',
      "Returns everything the Credits screen needs in one call: the spendable balance, the client's " +
        'own referral code with a shareable link, and the credit history (earned / redeemed / returned), ' +
        'newest first, paginated.',
      '',
      'Credits are worth ₹1 each, never expire, cannot be bought and have no cash value. At checkout ' +
        'they can cover at most 30% of one quote (the exact maximum for a project comes from ' +
        '`GET /projects/:id/payment-summary`, not from this endpoint).',
      '',
      "Money is in **paise** (₹1 = 100 paise). The caller's identity comes from the token: there is " +
        "no way to read another client's credits.",
    ].join('\n'),
  })
  @ApiOkResponse({
    type: CreditsOverviewDto,
    description:
      'Balance, referral info and one page of history. A brand-new client gets `balancePaise: 0` ' +
      'and an empty `ledger.items` (render an empty state, not an error).',
  })
  @ApiBadRequestResponse({
    type: ApiErrorResponseDto,
    description:
      '`page` or `limit` is not a whole number, `page` < 1, or `limit` is outside 1–100.',
  })
  @ApiNotFoundResponse({
    type: ApiErrorResponseDto,
    description: 'The account has no client profile yet (onboarding not finished).',
  })
  get(
    @CurrentUser() user: JwtPayload,
    @Query() query: CreditsQueryDto,
  ): Promise<CreditsOverviewDto> {
    return this.credits.getOverview(user.sub, query.page, query.limit);
  }
}
