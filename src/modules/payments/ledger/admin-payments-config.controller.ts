import { Body, Controller, Get, Put, Req, UseGuards } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Request } from 'express';
import { ApiErrorResponseDto } from '../../../common/dto/api-error-response.dto';
import { CurrentUser, JwtPayload } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { BusinessConfigService } from './business-config.service';
import { PaymentsConfigEntryDto } from './dto/payments-config-entry.dto';
import {
  PAYMENTS_CONFIG_DOCS_TABLE,
  UpdatePaymentsConfigDto,
} from './dto/update-payments-config.dto';

const UNITS_NOTE =
  'Units: money is in **paise** (₹1 = 100 paise), percentages in **basis points** (1% = 100 bps, 30% = 3000).';

/** AdminX: view and edit payment rules (spec §8.4, §13.2). FOUNDER passes RolesGuard too. */
@ApiTags('Admin · Payments config')
@ApiBearerAuth()
@Controller('admin/config/payments')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
@ApiUnauthorizedResponse({
  type: ApiErrorResponseDto,
  description: 'No `Authorization: Bearer <token>` header, or the token is invalid/expired.',
})
@ApiForbiddenResponse({
  type: ApiErrorResponseDto,
  description: 'Logged in, but not an ADMIN or FOUNDER. Hide this screen for other roles.',
})
@ApiTooManyRequestsResponse({
  type: ApiErrorResponseDto,
  description: 'Rate limited. Wait `retryAfter` seconds.',
})
export class AdminPaymentsConfigController {
  constructor(private readonly config: BusinessConfigService) {}

  @Get()
  @ApiOperation({
    summary: 'List all payment rules',
    description: [
      '**Who:** ADMIN, FOUNDER. **Used by:** AdminX → Settings → Payments.',
      '',
      'Returns every payment rule (credit cap, TDS, reserve, payout SLAs…) with its current value, ' +
        'default, allowed range and who changed it last. Build the settings form from this response: ' +
        'render a number field for `type: "int"` (validate with `min`/`max`) and a toggle for `type: "bool"`, ' +
        'with `description` as help text.',
      '',
      UNITS_NOTE,
      '',
      PAYMENTS_CONFIG_DOCS_TABLE,
    ].join('\n'),
  })
  @ApiOkResponse({
    type: [PaymentsConfigEntryDto],
    description: 'All 12 rules, always in the same order.',
  })
  list(): Promise<PaymentsConfigEntryDto[]> {
    return this.config.list();
  }

  @Put()
  @ApiOperation({
    summary: 'Change one or more payment rules',
    description: [
      '**Who:** ADMIN, FOUNDER. **Used by:** the Save button on AdminX → Settings → Payments.',
      '',
      'Send only the rules that changed. Every value is checked against its allowed range; ' +
        'if **any** entry is invalid the whole request is rejected and nothing is saved, so the form ' +
        'can show all errors at once. On success the change is recorded in the audit log ' +
        '(who, when, before and after values, IP) and the full updated list is returned, ' +
        'so the form can refresh from the response without another GET.',
      '',
      'Changes take effect immediately for new payments, refunds and payouts. Money already ' +
        'booked is never recalculated.',
      '',
      UNITS_NOTE,
    ].join('\n'),
  })
  @ApiBody({
    type: UpdatePaymentsConfigDto,
    examples: {
      lowerCreditCap: {
        summary: 'Lower the credit cap to 25%',
        value: { changes: [{ key: 'credits.capBps', value: 2500 }] },
      },
      severalRules: {
        summary: 'Change several rules at once',
        value: {
          changes: [
            { key: 'payout.silentReleaseDays', value: 10 },
            { key: 'reserve.holdDays', value: 120 },
            { key: 'tds.roundToRupee', value: false },
          ],
        },
      },
    },
  })
  @ApiOkResponse({
    type: [PaymentsConfigEntryDto],
    description: 'Saved. Returns all 12 rules with their new values.',
  })
  @ApiBadRequestResponse({
    type: ApiErrorResponseDto,
    description:
      'Nothing was saved. Reasons (all listed in `message`, joined by "; "): unknown key, ' +
      'value outside the allowed range, wrong type (e.g. `"2500"` as a string, or a number for a ' +
      'boolean rule), the same key twice, an empty `changes` list, or extra fields in the body.',
  })
  update(
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdatePaymentsConfigDto,
    @Req() req: Request,
  ): Promise<PaymentsConfigEntryDto[]> {
    return this.config.update({ id: user.sub, role: user.role }, dto.changes, req.ip ?? null);
  }
}
