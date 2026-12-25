import { PartialType, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsBoolean } from 'class-validator';
import { CreateWorkRequestDto } from './create-work-request.dto';

export class UpdateDraftDto extends PartialType(CreateWorkRequestDto) {
  @ApiPropertyOptional({
    example: true,
    description: 'Set to true to submit draft for supervisor review',
  })
  @IsOptional()
  @IsBoolean()
  submit?: boolean;
}

