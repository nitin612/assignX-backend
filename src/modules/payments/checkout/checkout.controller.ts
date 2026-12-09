import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { Throttle } from '@nestjs/throttler';
import { Request } from 'express';
import {
  ApiIdempotencyKeyHeader,
  IdempotencyKey,
} from '../../../common/decorators/idempotency-key.decorator';
import { ApiErrorResponseDto } from '../../../common/dto/api-error-response.dto';
import { UserThrottlerGuard } from '../../../common/guards/user-throttler.guard';
import { CurrentUser, JwtPayload } from '../../auth/decorators/current-user.decorator';
import { Roles } from '../../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../../auth/guards/roles.guard';
import { CheckoutService } from './checkout.service';
import { CreatePaymentIntentDto } from './dto/create-payment-intent.dto';
import { PaymentIntentResponseDto } from './dto/payment-intent-response.dto';
import { PaymentSummaryDto } from './dto/payment-summary.dto';

const MONEY_NOTE =
  'Money is in the **minor unit** of the currency (paise for INR, cents for USD…): divide by 100 to display.';

@ApiTags('Payments · Checkout')
@ApiBearerAuth()
@Controller('projects/:projectId')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.CLIENT)
@ApiUnauthorizedResponse({
  type: ApiErrorResponseDto,
  description: 'No `Authorization: Bearer <token>` header, or the token is invalid/expired.',
})
@ApiForbiddenResponse({
  type: ApiErrorResponseDto,
  description: 'Logged in, but not a client.',
})
@ApiNotFoundResponse({
  type: ApiErrorResponseDto,
  description:
    'The project does not exist **or belongs to someone else** (we never reveal which). Go back to the project list.',
})
@ApiBadRequestResponse({
  type: ApiErrorResponseDto,
  description:
    'Malformed input: the project id is not a UUID, or the body/header is invalid (see `message`).',
})
@ApiTooManyRequestsResponse({
  type: ApiErrorResponseDto,
  description: 'Rate limited. Wait `retryAfter` seconds.',
})
export class CheckoutController {
  constructor(private readonly checkout: CheckoutService) {}

  @Get('payment-summary')
  @ApiOperation({
    summary: 'Price breakdown for the payment screen',
    description: [
      '**Who:** the CLIENT who owns the project. **Used by:** the payment screen, before the client taps Pay.',
      '',
      "Returns the quote, the client's credit balance, how many credits could be used and what the " +
        'client would pay with and without them. Re-fetch it when the client toggles "Use my credits" ' +
        'or when the screen regains focus (the quote or balance may have changed).',
      '',
      'Works for any project status. Show the Pay button only when `status` is `AWAITING_PAYMENT` ' +
        'and `quote` is not null.',
      '',
      MONEY_NOTE,
    ].join('\n'),
  })
  @ApiOkResponse({ type: PaymentSummaryDto })
  summary(
    @CurrentUser() user: JwtPayload,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ): Promise<PaymentSummaryDto> {
    return this.checkout.getSummary(user, projectId);
  }

  @Post('payment-intent')
  @HttpCode(200)
  @UseGuards(UserThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiIdempotencyKeyHeader()
  @ApiOperation({
    summary: 'Start a payment: create (or reuse) the Razorpay order',
    description: [
      '**Who:** the CLIENT who owns the project. **Used by:** the Pay button. Call it, then open ' +
        'Razorpay Checkout with the returned `razorpayOrderId`, `keyId`, `amountMinor` and `currency`.',
      '',
      'The amount is calculated on the server from the saved quote. You only say whether to use ' +
        'credits; there is no way to send an amount. If credits are used they are **reserved** for ' +
        'this order and given back automatically if the payment is abandoned, the quote changes, or ' +
        'the project is cancelled.',
      '',
      '**Safe to retry.** Send the same `Idempotency-Key` when retrying one click (timeout, double ' +
        'click) and you get the same order back. If the client changes something (credits on/off) and ' +
        'taps Pay again, use a **new** key.',
      '',
      'If the project already has an open order for the same quote and the same credits choice, that ' +
        'order is returned instead of creating another.',
      '',
      'Limit: 10 requests per minute per user.',
      '',
      MONEY_NOTE,
    ].join('\n'),
  })
  @ApiOkResponse({ type: PaymentIntentResponseDto })
  @ApiConflictResponse({
    type: ApiErrorResponseDto,
    description:
      '**409**, one of: *Project already paid* (show "already paid", refresh the project); ' +
      '*This payment attempt is no longer valid* (the order was replaced: retry with a NEW ' +
      'Idempotency-Key); *A payment is already being prepared* (wait a few seconds and retry); ' +
      '*Not enough credits available* (balance changed: reload the summary).',
  })
  @ApiUnprocessableEntityResponse({
    type: ApiErrorResponseDto,
    description:
      '**422**, one of: *Project is not awaiting payment*; *No quote* (not quoted yet); ' +
      '*Quote expired* (ask for a new quote); *Amount below minimum*; *This Idempotency-Key was used ' +
      'for another project* (generate a fresh key per click). Show `message` to the user.',
  })
  @ApiServiceUnavailableResponse({
    type: ApiErrorResponseDto,
    description:
      'The payment provider could not create the order. Nothing was charged and credits were ' +
      'released. Show "Payment provider unavailable" and let the client retry with a NEW Idempotency-Key.',
  })
  intent(
    @CurrentUser() user: JwtPayload,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: CreatePaymentIntentDto,
    @IdempotencyKey() idempotencyKey: string,
    @Req() req: Request,
  ): Promise<PaymentIntentResponseDto> {
    return this.checkout.createPaymentIntent(user, projectId, dto, idempotencyKey, req.ip ?? null);
  }
}
