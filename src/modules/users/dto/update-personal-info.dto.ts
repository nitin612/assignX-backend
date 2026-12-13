import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { E164_PHONE, IsTimeZoneLabel, NormalizePhone } from './validators';

const PHONE_MESSAGE = 'must be an international number starting with + and country code';

export class UpdatePersonalInfoDto {
  @ApiPropertyOptional({ example: 'Alex', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  firstName?: string;

  @ApiPropertyOptional({ example: 'Vance', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  lastName?: string;

  @ApiPropertyOptional({ example: 'Alex Vance', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  fullName?: string;

  @ApiPropertyOptional({
    example: '+91 98200 55112',
    description: 'Spaces, dashes and brackets are removed before saving',
  })
  @IsOptional()
  @NormalizePhone()
  @IsString()
  @Matches(E164_PHONE, { message: `phone ${PHONE_MESSAGE}` })
  phone?: string;

  @ApiPropertyOptional({ example: '+919820055112' })
  @IsOptional()
  @NormalizePhone()
  @IsString()
  @Matches(E164_PHONE, { message: `phoneE164 ${PHONE_MESSAGE}` })
  phoneE164?: string;

  @ApiPropertyOptional({ example: 'Managing Director', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  designation?: string;

  @ApiPropertyOptional({ example: 'Executive Operations', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  department?: string;

  @ApiPropertyOptional({ example: 'Asia/Kolkata (IST +5:30)' })
  @IsOptional()
  @IsString()
  @IsTimeZoneLabel()
  timezone?: string;
}
