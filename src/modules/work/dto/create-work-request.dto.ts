import {
  Allow,
  IsString,
  IsNotEmpty,
  IsOptional,
  IsArray,
  IsNumber,
  IsBoolean,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class AttachmentInputDto {
  @ApiProperty({ example: 'specification.pdf' })
  @IsString()
  @IsNotEmpty()
  fileName!: string;

  @ApiProperty({ example: '/uploads/projects/1720000000000-specification.pdf' })
  @IsString()
  @IsNotEmpty()
  fileUrl!: string;

  @ApiProperty({ example: 'application/pdf' })
  @IsString()
  @IsNotEmpty()
  fileType!: string;

  @ApiProperty({ example: 1048576 })
  @IsNumber()
  fileSize!: number;
}

export class CreateWorkRequestDto {
  @ApiProperty({
    example: 'I need a modern website for my restaurant with online table reservation',
    description: 'Plain English business outcome description',
  })
  @IsString()
  @IsNotEmpty()
  outcomeDescription!: string;

  @ApiProperty({
    example: 'Website Development',
    description: 'Category name or enum value (e.g. Website Development, Mobile App Development, etc.)',
  })
  @IsString()
  @IsNotEmpty()
  category!: string;

  @ApiPropertyOptional({
    example: 'Restaurant Website & Table Booking',
    description: 'Project title (auto-generated from outcome if omitted)',
  })
  @IsOptional()
  @IsString()
  title?: string;

  @ApiPropertyOptional({
    example: 'Customer reservation flow, mobile-friendly menu, SEO, and contact booking.',
    description: 'Detailed scope or requirements',
  })
  @IsOptional()
  @IsString()
  detailedDescription?: string;

  @ApiPropertyOptional({
    example: ['Online menu with filters', 'Real-time table booking', 'Events showcase'],
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  requiredFeatures?: string[];

  @ApiPropertyOptional({
    example: ['https://dribbble.com/shots/example', 'https://competitor.com'],
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  referenceLinks?: string[];

  @ApiPropertyOptional({
    type: [AttachmentInputDto],
    description: 'Uploaded attachments metadata',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AttachmentInputDto)
  attachments?: AttachmentInputDto[];

  @ApiPropertyOptional({
    example: 'Next.js, Tailwind CSS, PostgreSQL',
    description: 'Preferred tech stack or tools',
  })
  @IsOptional()
  @IsString()
  preferredTech?: string;

  @ApiPropertyOptional({
    example: 'Launch required before holiday festival season.',
    description: 'Additional notes or considerations',
  })
  @IsOptional()
  @IsString()
  additionalNotes?: string;

  @ApiPropertyOptional({
    example: 'range',
    enum: ['fixed', 'range', 'estimate'],
    description: 'Budget type selection',
  })
  @IsOptional()
  @IsString()
  budgetType?: string;

  @ApiPropertyOptional({ example: 50000 })
  @IsOptional()
  @IsNumber()
  budgetMin?: number;

  @ApiPropertyOptional({ example: 90000 })
  @IsOptional()
  @IsNumber()
  budgetMax?: number;

  @ApiPropertyOptional({ example: 75000 })
  @IsOptional()
  @IsNumber()
  budgetFixed?: number;

  @ApiPropertyOptional({ example: 'INR (₹)' })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({
    example: 'deadline',
    enum: ['asap', 'deadline', 'flexible'],
  })
  @IsOptional()
  @IsString()
  timelineType?: string;

  @ApiPropertyOptional({ example: '2026-11-30' })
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

  @ApiPropertyOptional({ example: 'Within 4 weeks' })
  @IsOptional()
  @IsString()
  deadlineText?: string;

  @ApiPropertyOptional({
    example: false,
    description: 'Save as draft without submitting for supervisor review',
  })
  @IsOptional()
  @IsBoolean()
  isDraft?: boolean;
}

