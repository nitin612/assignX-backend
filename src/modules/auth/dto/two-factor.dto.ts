import { IsNotEmpty, IsString, Length, IsEmail, IsOptional } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class TwoFactorEnableDto {
  @ApiProperty({ example: '123456', description: '6-digit TOTP code from authenticator app' })
  @IsString()
  @IsNotEmpty()
  @Length(6, 6, { message: 'Code must be exactly 6 digits' })
  code: string;
}

export class TwoFactorValidateDto {
  @ApiProperty({ example: 'alex.vance@apexgroup.com' })
  @IsEmail()
  email: string;

  @ApiProperty({ example: '123456', description: '6-digit TOTP code or backup code' })
  @IsString()
  @IsNotEmpty()
  code: string;

  @ApiPropertyOptional({ example: 'short-lived-temp-token-uuid' })
  @IsOptional()
  @IsString()
  tempToken?: string;
}

