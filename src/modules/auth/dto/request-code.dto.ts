import { IsEmail, IsIn, IsOptional } from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { OtpPurpose } from '@prisma/client';
import { PUBLIC_OTP_PURPOSES } from '../auth.constants';

export class RequestCodeDto {
  @ApiProperty({ example: 'user@example.com' })
  @IsEmail({}, { message: 'Must be a valid email address' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  email: string;

  @ApiPropertyOptional({ enum: PUBLIC_OTP_PURPOSES, default: OtpPurpose.LOGIN })
  @IsOptional()
  @IsIn(PUBLIC_OTP_PURPOSES)
  purpose?: OtpPurpose;
}

