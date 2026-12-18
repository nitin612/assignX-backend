import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  BULK_MODERATE_MAX,
  HISTORY_MAX_PAGE_SIZE,
  MAX_ATTACHMENTS_PER_MESSAGE,
  MESSAGE_MAX_LENGTH,
} from '../chat.constants';
import { WireChannel } from '../chat.types';

export class SendMessageDto {
  @ApiProperty({ maxLength: MESSAGE_MAX_LENGTH, description: 'May be empty when attachments are sent' })
  @IsString()
  @MaxLength(MESSAGE_MAX_LENGTH)
  body: string;

  @ApiPropertyOptional({
    description:
      'Client-generated id (e.g. a UUID). Resending with the same id returns the original message, ' +
      'so offline-queued messages can be retried safely.',
    maxLength: 64,
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Matches(/^[A-Za-z0-9_-]+$/, { message: 'clientMessageId may contain only letters, digits, _ and -' })
  clientMessageId?: string;

  @ApiPropertyOptional({
    type: [String],
    description: 'Ids returned by the chat attachment upload endpoint',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_ATTACHMENTS_PER_MESSAGE)
  @IsUUID('all', { each: true })
  attachmentIds?: string[];
}

export class ListMessagesQueryDto {
  @ApiPropertyOptional({ description: 'Message id cursor. Returns messages older than this one.' })
  @IsOptional()
  @IsUUID()
  before?: string;

  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: HISTORY_MAX_PAGE_SIZE })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(HISTORY_MAX_PAGE_SIZE)
  limit?: number;
}

export class ModerateMessageDto {
  @ApiProperty({ enum: ['approve', 'remove'] })
  @IsIn(['approve', 'remove'])
  action: 'approve' | 'remove';

  @ApiPropertyOptional({ maxLength: 500, description: 'Internal note, recorded in the audit log' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

/** `POST /portal/messages/moderate` (CH-003) */
export class BulkModerateDto extends ModerateMessageDto {
  @ApiProperty({ type: [String], minItems: 1, maxItems: BULK_MODERATE_MAX })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(BULK_MODERATE_MAX)
  @IsUUID('all', { each: true })
  ids: string[];
}

export class HeldQueueQueryDto {
  @ApiPropertyOptional({ description: 'Limit to one project' })
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: HISTORY_MAX_PAGE_SIZE })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(HISTORY_MAX_PAGE_SIZE)
  limit?: number;
}

/** Socket payloads */
export class WsProjectDto {
  @IsString()
  @MaxLength(64)
  projectId: string;
}

export class WsSendMessageDto extends SendMessageDto {
  @IsString()
  @MaxLength(64)
  projectId: string;

  @IsIn(['client', 'internal'])
  channel: WireChannel;
}
