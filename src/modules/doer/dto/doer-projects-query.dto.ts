import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { WorkBucket } from '../doer-work.mapper';

/** `GET /doer/projects` (docs/specs/doer-work.md §2) */
export class DoerProjectsQueryDto {
  @ApiPropertyOptional({ enum: ['active', 'closed'], default: 'active' })
  @IsOptional()
  @IsIn(['active', 'closed'])
  bucket?: WorkBucket;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ description: 'The nextCursor of the previous page' })
  @IsOptional()
  @IsUUID()
  cursor?: string;
}
