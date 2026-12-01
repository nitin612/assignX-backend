import { IsEmail, IsNotEmpty, IsString, Length, IsOptional, IsIn } from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { OtpPurpose } from '@prisma/client';
import { PUBLIC_OTP_PURPOSES } from '../auth.constants';

export class VerifyCodeDto {
  @ApiProperty({ example: 'user@example.com' })
  @IsEmail({}, { message: 'Must be a valid email address' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  email: string;

  @ApiProperty({ example: '123456', description: '6-digit OTP code' })
  @IsString()
  @IsNotEmpty()
  @Length(6, 6, { message: 'Code must be exactly 6 digits' })
  code: string;

  @ApiPropertyOptional({ enum: PUBLIC_OTP_PURPOSES, default: OtpPurpose.LOGIN })
  @IsOptional()
  @IsIn(PUBLIC_OTP_PURPOSES)
  purpose?: OtpPurpose;
}

