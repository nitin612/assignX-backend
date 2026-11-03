import {
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MinLength,
  MaxLength,
  Matches,
  IsDateString,
  IsArray,
  IsInt,
  Min,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Role, ClientSegment, ExperienceTier } from '@prisma/client';

export class RegisterDto {
  @ApiProperty({ example: 'user@example.com' })
  @IsEmail({}, { message: 'Must be a valid email address' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  email: string;

  @ApiProperty({ example: '+919876543210', description: 'E.164 formatted phone number' })
  @IsString()
  @IsNotEmpty()
  @Matches(/^\+[1-9]\d{1,14}$/, {
    message: 'Phone number must be in E.164 format (e.g. +919876543210)',
  })
  phoneE164: string;

  @ApiProperty({ example: 'Jane Doe' })
  @IsString()
  @IsNotEmpty()
  @MinLength(2, { message: 'Full name must be at least 2 characters' })
  @MaxLength(80, { message: 'Full name cannot exceed 80 characters' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  fullName: string;

  @ApiProperty({ example: '2000-01-15', description: 'Date of birth (YYYY-MM-DD), must be 18+' })
  @IsDateString({}, { message: 'Date of birth must be a valid ISO date string (YYYY-MM-DD)' })
  dateOfBirth: string;

  @ApiProperty({ example: 'SecretP@ss123', minLength: 8 })
  @IsString()
  @MinLength(8, { message: 'Password must be at least 8 characters long' })
  password: string;

  @ApiProperty({
    enum: Role,
    example: Role.CLIENT,
    description: 'Role of the user (CLIENT, DOER, SUPERVISOR, QQD, SUPPORT, ADMIN, FOUNDER)',
  })
  @IsEnum(Role, {
    message: `Role must be one of: ${Object.values(Role).join(', ')}`,
  })
  role: Role;

  // Optional Client Profile fields
  @ApiPropertyOptional({ enum: ClientSegment, example: ClientSegment.INDIVIDUAL })
  @IsOptional()
  @IsEnum(ClientSegment)
  segment?: ClientSegment;

  @ApiPropertyOptional({ example: 'Acme Corp' })
  @IsOptional()
  @IsString()
  businessName?: string;

  @ApiPropertyOptional({ example: '29ABCDE1234F1Z5' })
  @IsOptional()
  @IsString()
  gstin?: string;

  @ApiPropertyOptional({ example: 'INR', default: 'INR' })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({ example: 'Google' })
  @IsOptional()
  @IsString()
  acquisitionSource?: string;

  // Optional Doer Profile fields
  @ApiPropertyOptional({ example: ['Writing & Content', 'Design'] })
  @IsOptional()
  @IsArray()
  fields?: string[];

  @ApiPropertyOptional({ example: ['Blog writing', 'Logo design'] })
  @IsOptional()
  @IsArray()
  subCategories?: string[];

  @ApiPropertyOptional({ enum: ExperienceTier, example: ExperienceTier.INTERMEDIATE })
  @IsOptional()
  @IsEnum(ExperienceTier)
  experienceTier?: ExperienceTier;

  @ApiPropertyOptional({ example: 3 })
  @IsOptional()
  @IsInt()
  @Min(0)
  yearsExperience?: number;
}

