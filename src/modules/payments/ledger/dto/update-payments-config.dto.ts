import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDefined,
  IsIn,
  IsString,
  ValidateNested,
} from 'class-validator';
import { PAYMENTS_CONFIG, PAYMENTS_CONFIG_KEYS } from '../business-config.definitions';

/** Markdown table of every rule, generated from the definitions so the docs never drift. */
export const PAYMENTS_CONFIG_DOCS_TABLE = [
  '| key | type | default | allowed | what it controls |',
  '|---|---|---|---|---|',
  ...PAYMENTS_CONFIG_KEYS.map((key) => {
    const def = PAYMENTS_CONFIG[key];
    const allowed = def.type === 'int' ? `${def.min} – ${def.max}` : 'true / false';
    return `| \`${key}\` | ${def.type === 'int' ? 'integer' : 'boolean'} | ${def.default} | ${allowed} | ${def.description} |`;
  }),
].join('\n');

export class PaymentsConfigChangeDto {
  @ApiProperty({
    enum: PAYMENTS_CONFIG_KEYS,
    example: 'credits.capBps',
    description:
      'Which rule to change. Must be one of the keys returned by GET /admin/config/payments.',
  })
  @IsString()
  @IsIn(PAYMENTS_CONFIG_KEYS)
  key: string;

  @ApiProperty({
    oneOf: [{ type: 'integer' }, { type: 'boolean' }],
    example: 2500,
    description:
      'New value. Integer keys take a whole number inside the key\'s `min`–`max` (send numbers, not strings: `2500`, not `"2500"`). ' +
      'Boolean keys take `true` or `false`. Money is in paise (₹1 = 100), percentages in basis points (1% = 100).',
  })
  @IsDefined()
  value: number | boolean;
}

export class UpdatePaymentsConfigDto {
  @ApiProperty({
    type: [PaymentsConfigChangeDto],
    minItems: 1,
    maxItems: PAYMENTS_CONFIG_KEYS.length,
    description:
      'One entry per rule to change. Send only the rules you are changing; the rest keep their value. ' +
      'Each key may appear once. The request is all-or-nothing: if any entry is invalid, nothing is saved.',
    example: [
      { key: 'credits.capBps', value: 2500 },
      { key: 'tds.roundToRupee', value: true },
    ],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(PAYMENTS_CONFIG_KEYS.length)
  @ValidateNested({ each: true })
  @Type(() => PaymentsConfigChangeDto)
  changes: PaymentsConfigChangeDto[];
}
