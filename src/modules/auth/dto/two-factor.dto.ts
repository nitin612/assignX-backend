import { IsNotEmpty, IsString, Length, IsEmail, Matches } from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';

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
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  email: string;

  @ApiProperty({ example: '123456', description: '6-digit TOTP code or backup code' })
  @IsString()
  @IsNotEmpty()
  @Length(6, 8, { message: 'Invalid code format' })
  code: string;

  @ApiProperty({
    description:
      'Single-use challenge token returned by /auth/login when 2FA is required (valid 5 minutes)',
  })
  @IsString()
  @Matches(/^[a-f0-9]{64}$/, { message: 'Invalid challenge token' })
  tempToken: string;
}
