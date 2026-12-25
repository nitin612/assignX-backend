import {
  Allow,
  IsString,
  IsNotEmpty,
  IsOptional,
  IsNumber,
  IsEmail,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class GuestAuthDto {
  @ApiProperty({ example: 'client@example.com' })
  @IsEmail()
  @IsNotEmpty()
  email!: string;

  @ApiProperty({ example: 'Pass1234!', minLength: 6 })
  @IsString()
  @MinLength(6)
  password!: string;

  @ApiProperty({ example: 'Alex Morgan' })
  @IsString()
  @IsNotEmpty()
  fullName!: string;

  @ApiPropertyOptional({ example: 'Morgan Enterprises' })
  @IsOptional()
  @IsString()
  companyName?: string;

  @ApiPropertyOptional({ example: '+919876543210' })
  @IsOptional()
  @IsString()
  phone?: string;
}

export class QuickCreateWorkDto {
  @ApiProperty({
    example: 'Build an e-commerce website for artisanal coffee with payment gateway',
  })
  @IsString()
  @IsNotEmpty()
  outcomeDescription!: string;

  @ApiPropertyOptional({
    example: 'Website Development',
    default: 'Website Development',
  })
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional({
    example: 'range',
    enum: ['fixed', 'range', 'estimate'],
  })
  @IsOptional()
  @IsString()
  budgetType?: string;

  @ApiPropertyOptional({ example: 60000 })
  @IsOptional()
  @IsNumber()
  budgetFixed?: number;

  @ApiPropertyOptional({ example: 40000 })
  @IsOptional()
  @IsNumber()
  budgetMin?: number;

  @ApiPropertyOptional({ example: 80000 })
  @IsOptional()
  @IsNumber()
  budgetMax?: number;

  @ApiPropertyOptional({
    example: 'deadline',
    enum: ['asap', 'deadline', 'flexible'],
  })
  @IsOptional()
  @IsString()
  timelineType?: string;

  @ApiPropertyOptional({ example: '2026-11-20' })
  @IsOptional()
  @IsString()
  deadlineDate?: string;

  @ApiPropertyOptional({
    example: 'America/New_York',
    description:
      "The browser's time zone: Intl.DateTimeFormat().resolvedOptions().timeZone. deadlineDate is the " +
      'last day in this zone (until 23:59:59). Missing or unknown: India time (Asia/Kolkata).',
  })
  @Allow()
  timeZone?: unknown;

  @ApiPropertyOptional({
    description: 'Registration info for guest users creating project without being logged in',
    type: GuestAuthDto,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => GuestAuthDto)
  guestAuth?: GuestAuthDto;
}

