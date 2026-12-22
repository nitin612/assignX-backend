import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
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
import { PUBLIC_SIGNUP_ROLES } from '../auth.constants';

export class RegisterDto {
  @ApiProperty({ example: 'user@example.com' })
  @IsEmail({}, { message: 'Must be a valid email address' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  email: string;

  @ApiPropertyOptional({
    example: 'SecretP@ss123',
    minLength: 8,
    description:
      'Leave out for email-code signup. Then the email must have been verified with /auth/verify-code in the last 30 minutes, and fullName, phoneE164 and dateOfBirth are required.',
  })
  @IsOptional()
  @IsString()
  @MinLength(8, { message: 'Password must be at least 8 characters long' })
  password?: string;

  @ApiPropertyOptional({ example: 'Jane Doe', description: 'Full name (or use name)' })
  @IsOptional()
  @IsString()
  @MinLength(2, { message: 'Name must be at least 2 characters' })
  @MaxLength(80, { message: 'Name cannot exceed 80 characters' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  fullName?: string;

  @ApiPropertyOptional({ example: 'Jane Doe', description: 'Quick registration name alias' })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  name?: string;

  @ApiPropertyOptional({ example: 'Jane' })
  @IsOptional()
  @IsString()
  firstName?: string;

  @ApiPropertyOptional({ example: 'Doe' })
  @IsOptional()
  @IsString()
  lastName?: string;

  @ApiPropertyOptional({ example: '+919876543210', description: 'E.164 formatted phone number' })
  @IsOptional()
  @IsString()
  @Matches(/^\+[1-9]\d{1,14}$/, {
    message: 'Phone number must be in E.164 format (e.g. +919876543210)',
  })
  phoneE164?: string;

  @ApiPropertyOptional({ example: '2000-01-15', description: 'Date of birth (YYYY-MM-DD), must be 18+' })
  @IsOptional()
  @IsDateString({}, { message: 'Date of birth must be a valid ISO date string (YYYY-MM-DD)' })
  dateOfBirth?: string;

  @ApiPropertyOptional({
    enum: PUBLIC_SIGNUP_ROLES,
    default: Role.CLIENT,
    example: Role.CLIENT,
    description:
      'Role of the user (defaults to CLIENT). Internal roles are appointed from AdminX and can never be self-assigned.',
  })
  @IsOptional()
  @IsIn(PUBLIC_SIGNUP_ROLES, {
    message: `Role must be one of: ${PUBLIC_SIGNUP_ROLES.join(', ')}`,
  })
  role?: Role;

  @ApiPropertyOptional({ example: 'Managing Director' })
  @IsOptional()
  @IsString()
  designation?: string;

  @ApiPropertyOptional({ example: 'Executive Operations' })
  @IsOptional()
  @IsString()
  department?: string;

  @ApiPropertyOptional({ example: 'Asia/Kolkata (IST +5:30)' })
  @IsOptional()
  @IsString()
  timezone?: string;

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

  @ApiPropertyOptional({
    example: false,
    description:
      'True when the client ticked "Not on WhatsApp" on the signup form. phoneE164 is then a normal phone number and WhatsApp notifications start switched off.',
  })
  @IsOptional()
  @IsBoolean()
  notOnWhatsapp?: boolean;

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
