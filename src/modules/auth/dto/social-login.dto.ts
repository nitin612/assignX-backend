import { IsIn, IsNotEmpty, IsOptional, IsString, IsEmail } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class SocialLoginDto {
  @ApiProperty({ example: 'google', enum: ['google', 'github'] })
  @IsString()
  @IsIn(['google', 'github'], { message: 'Provider must be google or github' })
  provider: 'google' | 'github';

  @ApiProperty({ example: 'eyJhbGciOiJSUzI1NiIsImtpZCI6...' })
  @IsString()
  @IsNotEmpty({ message: 'idToken is required' })
  idToken: string;

  @ApiPropertyOptional({ example: 'alex.vance@example.com' })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({ example: 'Alex Vance' })
  @IsOptional()
  @IsString()
  name?: string;
}

