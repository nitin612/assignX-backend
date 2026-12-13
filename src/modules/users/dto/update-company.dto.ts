import { IsOptional, IsString, IsUrl, Matches, MaxLength } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { GSTIN, ToUpperCase } from './validators';

export class UpdateCompanyDto {
  @ApiPropertyOptional({ example: 'Apex Hospitality Group Pvt. Ltd.', maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  companyName?: string;

  @ApiPropertyOptional({ example: '27AABCA1234F1Z8', description: 'Saved in upper case' })
  @IsOptional()
  @ToUpperCase()
  @IsString()
  @Matches(GSTIN, { message: 'gstNumber must be a valid 15-character GSTIN' })
  gstNumber?: string;

  @ApiPropertyOptional({
    example: 'Level 14, Tower B, Peninsula Business Park, Lower Parel',
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  registeredAddress?: string;

  @ApiPropertyOptional({ example: 'Mumbai', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string;

  @ApiPropertyOptional({ example: 'India', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  country?: string;

  @ApiPropertyOptional({ example: 'https://apexgroup.com', maxLength: 2048 })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: false },
    { message: 'website must be a valid http(s) web address' },
  )
  website?: string;

  @ApiPropertyOptional({ example: 'INR (₹)', maxLength: 20 })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  currency?: string;
}
