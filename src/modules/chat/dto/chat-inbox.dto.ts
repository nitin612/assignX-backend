import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsUUID } from 'class-validator';
import { WireChannel } from '../chat.types';

/** `POST /projects/:id/chat/read` (CH-004) */
export class MarkReadDto {
  @ApiProperty({ enum: ['client', 'internal'] })
  @IsIn(['client', 'internal'])
  channel: WireChannel;

  @ApiProperty({ description: 'The newest message the reader has seen in this channel' })
  @IsUUID()
  lastReadMessageId: string;
}
