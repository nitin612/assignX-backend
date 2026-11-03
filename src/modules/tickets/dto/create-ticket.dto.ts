import { IsNotEmpty, IsOptional, IsString, MinLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateTicketDto {
  @ApiProperty({ example: 'Timeline & Milestone Delay on Hotel PMS' })
  @IsString()
  @IsNotEmpty({ message: 'Subject is required' })
  @MinLength(5, { message: 'Subject must be at least 5 characters' })
  subject: string;

  @ApiProperty({ example: 'Timeline & Milestone Delay' })
  @IsString()
  @IsNotEmpty({ message: 'Issue type is required' })
  issueType: string;

  @ApiProperty({
    example: 'The deliverable handover for Milestone 2 was delayed by 3 business days without notice.',
  })
  @IsString()
  @IsNotEmpty({ message: 'Description is required' })
  @MinLength(10, { message: 'Description must be at least 10 characters' })
  description: string;

  @ApiPropertyOptional({ example: 'p-101' })
  @IsOptional()
  @IsString()
  projectId?: string;

  @ApiPropertyOptional({ example: 'Hotel PMS & Booking Engine API' })
  @IsOptional()
  @IsString()
  projectTitle?: string;
}

