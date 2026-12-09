import { ApiProperty } from '@nestjs/swagger';

export class PaymentSummaryQuoteDto {
  @ApiProperty({
    example: 1250000,
    description:
      'Quote total in the **minor unit** of `currency` (paise for INR, cents for USD…). ' +
      'Divide by 100 to display.',
  })
  amountMinor: number;

  @ApiProperty({
    example: 'INR',
    enum: ['INR', 'USD', 'GBP', 'AUD', 'EUR', 'AED', 'CAD'],
    description: 'Currency the client pays in.',
  })
  currency: string;

  @ApiProperty({
    example: '2026-12-20T10:00:00.000Z',
    nullable: true,
    type: String,
    description:
      'Quote validity end (UTC). After this, `POST payment-intent` returns 422 and the client ' +
      'needs a new quote. `null` = no expiry. Show a countdown when it is near.',
  })
  expiresAt: string | null;

  @ApiProperty({
    example: 'Includes two revision rounds.',
    nullable: true,
    type: String,
    description: 'Note from the AssignExperts team shown under the price. May be `null`.',
  })
  note: string | null;
}

export class PaymentSummaryCreditsDto {
  @ApiProperty({
    example: 50000,
    description:
      "Client's spendable credits in **paise** (₹1 = 100 paise), whatever the quote currency.",
  })
  balancePaise: number;

  @ApiProperty({
    example: 375000,
    description:
      'Most credits this quote could take (the admin-set cap, normally 30% of the quote), in the ' +
      'quote\'s minor unit. Use for the hint "Credits can cover up to …".',
  })
  maxApplicableMinor: number;

  @ApiProperty({
    example: 50000,
    description:
      'Credits that will actually be used if the client ticks "Use my credits": the smaller of ' +
      '`maxApplicableMinor` and the balance converted to the quote currency. Quote minor unit.',
  })
  applicableMinor: number;
}

export class PaymentSummaryPayableDto {
  @ApiProperty({
    example: 1200000,
    description: 'Amount to pay with credits applied (minor unit).',
  })
  withCredits: number;

  @ApiProperty({ example: 1250000, description: 'Amount to pay without credits (minor unit).' })
  withoutCredits: number;
}

export class PaymentSummaryDto {
  @ApiProperty({ example: '0b0f6a54-7d7c-4c5e-9b57-8f6a0d3c2a11' })
  projectId: string;

  @ApiProperty({
    example: 'AWAITING_PAYMENT',
    description:
      'Project status. Show the Pay button only for `AWAITING_PAYMENT` and a non-null `quote`. ' +
      'Any later status means the project is already paid (or cancelled).',
  })
  status: string;

  @ApiProperty({
    type: PaymentSummaryQuoteDto,
    nullable: true,
    description: '`null` while the team has not set a quote yet: show "Quote on its way".',
  })
  quote: PaymentSummaryQuoteDto | null;

  @ApiProperty({ type: PaymentSummaryCreditsDto })
  credits: PaymentSummaryCreditsDto;

  @ApiProperty({
    type: PaymentSummaryPayableDto,
    nullable: true,
    description: '`null` when there is no quote.',
  })
  payableMinor: PaymentSummaryPayableDto | null;
}
