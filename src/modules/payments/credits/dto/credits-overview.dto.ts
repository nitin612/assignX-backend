import { ApiProperty } from '@nestjs/swagger';

export type CreditLedgerItemKind = 'EARNED' | 'REDEEMED' | 'RETURNED' | 'ADJUSTMENT';

export class ReferralInfoDto {
  @ApiProperty({
    example: 'AX-3F9A1C',
    description: 'The client\'s own referral code. Show it with a "Copy" button.',
  })
  code: string;

  @ApiProperty({
    example: 'https://app.assignexperts.com/signup?ref=AX-3F9A1C',
    description:
      'Ready-to-share signup link that pre-fills the code. Use it for the share / WhatsApp / copy-link buttons.',
  })
  link: string;
}

export class CreditLedgerItemDto {
  @ApiProperty({
    example: '0b0f6a54-7d7c-4c5e-9b57-8f6a0d3c2a11',
    description: 'Row id; use as the list key.',
  })
  id: string;

  @ApiProperty({
    enum: ['EARNED', 'REDEEMED', 'RETURNED', 'ADJUSTMENT'],
    example: 'EARNED',
    description:
      'What happened. `EARNED` = referral reward (+). `REDEEMED` = used on a project payment (−). ' +
      '`RETURNED` = given back because the payment did not complete or the project was refunded (+). ' +
      '`ADJUSTMENT` = manual correction by AssignExperts (+ or −). Use it to pick the icon and colour.',
  })
  kind: CreditLedgerItemKind;

  @ApiProperty({
    example: 'Referral reward',
    description: 'Plain-English label, safe to show as-is. Internal notes are never included.',
  })
  description: string;

  @ApiProperty({
    example: 20000,
    description:
      'Signed change in **paise** (₹1 = 100 paise): positive adds credits, negative spends them. ' +
      'Show as "+₹200.00" / "−₹200.00".',
  })
  amountPaise: number;

  @ApiProperty({
    example: 50000,
    description: 'The balance right after this row, in paise. Handy for a running-balance column.',
  })
  balanceAfterPaise: number;

  @ApiProperty({
    example: null,
    nullable: true,
    type: String,
    description: 'The project this row relates to, if any. Link to it when present.',
  })
  projectId: string | null;

  @ApiProperty({
    example: '2026-12-09T10:15:30.000Z',
    description: 'When it happened (UTC, ISO 8601).',
  })
  createdAt: string;
}

export class CreditLedgerPageDto {
  @ApiProperty({ type: [CreditLedgerItemDto], description: 'Newest first.' })
  items: CreditLedgerItemDto[];

  @ApiProperty({ example: 1, description: 'Current page (1-based).' })
  page: number;

  @ApiProperty({ example: 20, description: 'Page size used.' })
  limit: number;

  @ApiProperty({ example: 37, description: 'Total ledger rows across all pages.' })
  total: number;

  @ApiProperty({
    example: 2,
    description: '0 when the ledger is empty. Stop paging at `page >= totalPages`.',
  })
  totalPages: number;
}

export class CreditsOverviewDto {
  @ApiProperty({
    example: 50000,
    description:
      'Spendable credits in **paise**. Credits already reserved for a payment in progress are ' +
      'excluded (they show as a `REDEEMED` row until the payment completes or is abandoned).',
  })
  balancePaise: number;

  @ApiProperty({
    example: '500.00',
    description:
      'Same balance as a ready-to-display rupee string (no symbol). Do not parse it for maths.',
  })
  balanceInr: string;

  @ApiProperty({ type: ReferralInfoDto })
  referral: ReferralInfoDto;

  @ApiProperty({ type: CreditLedgerPageDto })
  ledger: CreditLedgerPageDto;
}
