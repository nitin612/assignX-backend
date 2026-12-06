import { ApiProperty } from '@nestjs/swagger';
import { PAYMENTS_CONFIG_KEYS } from '../business-config.definitions';

/** One payment rule as returned by GET/PUT /admin/config/payments. */
export class PaymentsConfigEntryDto {
  @ApiProperty({ enum: PAYMENTS_CONFIG_KEYS, example: 'credits.capBps', description: 'Rule id.' })
  key: string;

  @ApiProperty({
    oneOf: [{ type: 'integer' }, { type: 'boolean' }],
    example: 2500,
    description: 'Value in effect right now (the default if nobody has changed it).',
  })
  value: number | boolean;

  @ApiProperty({
    oneOf: [{ type: 'integer' }, { type: 'boolean' }],
    example: 3000,
    description:
      'Value the platform uses when the rule has never been set. Use it for a "Reset" button.',
  })
  defaultValue: number | boolean;

  @ApiProperty({
    example: false,
    description: 'True when `value` equals `defaultValue`. Handy for showing a "changed" badge.',
  })
  isDefault: boolean;

  @ApiProperty({
    enum: ['int', 'bool'],
    example: 'int',
    description: 'Input type to render: `int` → number field, `bool` → toggle.',
  })
  type: 'int' | 'bool';

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 0,
    description:
      'Smallest allowed value for `int` rules; null for `bool`. Use it to validate the input.',
  })
  min: number | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 3000,
    description: 'Largest allowed value for `int` rules; null for `bool`.',
  })
  max: number | null;

  @ApiProperty({
    example: 'Most of a single quote that credits may cover, in basis points (3000 = 30%).',
    description: 'Plain-English explanation, including the unit. Show it as help text.',
  })
  description: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    example: '2026-12-06T10:15:30.000Z',
    description: 'When an admin last changed it; null if never changed.',
  })
  updatedAt: string | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    example: '8b9f2c4e-1d3a-4c5b-9e7f-0a1b2c3d4e5f',
    description: 'User id of the admin who last changed it; null if never changed.',
  })
  updatedById: string | null;
}
