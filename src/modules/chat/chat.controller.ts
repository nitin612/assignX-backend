import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ChatChannel, Role } from '@prisma/client';
import { Request } from 'express';
import { createReadStream } from 'fs';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser, JwtPayload } from '../auth/decorators/current-user.decorator';
import { ChatInboxService } from './chat-inbox.service';
import { ChatService, UploadedChatFile } from './chat.service';
import { MarkReadDto } from './dto/chat-inbox.dto';
import {
  BulkModerateDto,
  HeldQueueQueryDto,
  ListMessagesQueryDto,
  ModerateMessageDto,
  SendMessageDto,
} from './dto/chat.dto';

@ApiTags('Chat')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller()
export class ChatController {
  constructor(
    private readonly chat: ChatService,
    private readonly inbox: ChatInboxService,
  ) {}

  // ----- Thread metadata -----

  @Get('projects/:id/chat')
  @ApiOperation({ summary: 'Chat metadata: channel access, read-only state, participant labels' })
  getChatMeta(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.chat.getChatMeta(user, id);
  }

  // ----- Inbox and read state (CH-004) -----

  @Get('chat/inbox')
  @ApiOperation({
    summary: 'Every chat thread the caller can read, newest activity first, with unread counts',
  })
  getInbox(@CurrentUser() user: JwtPayload) {
    return this.inbox.getInbox(user);
  }

  @Post('projects/:id/chat/read')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Move the caller's read marker forward (private; no read receipts)" })
  async markRead(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: MarkReadDto,
  ): Promise<void> {
    await this.inbox.markRead(user, id, dto);
  }

  // ----- Client channel -----

  @Get('projects/:id/messages')
  @ApiOperation({ summary: 'Client channel history (pages of 50, oldest first within a page)' })
  getClientMessages(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Query() query: ListMessagesQueryDto,
  ) {
    return this.chat.getHistory(user, id, ChatChannel.CLIENT, query);
  }

  @Post('projects/:id/messages')
  @ApiOperation({ summary: 'Send to the client channel. Screened messages may be held for review.' })
  @ApiResponse({ status: 201, description: 'Message accepted (status: sent | in_review | blocked)' })
  @ApiResponse({ status: 429, description: 'Rate limited (20 messages per minute)' })
  sendClientMessage(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: SendMessageDto,
  ) {
    return this.chat.sendMessage(user, id, ChatChannel.CLIENT, dto);
  }

  // ----- Internal channel (supervisor and doers) -----

  @Get('projects/:id/internal-messages')
  @ApiOperation({ summary: 'Internal channel history (never visible to the client)' })
  getInternalMessages(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Query() query: ListMessagesQueryDto,
  ) {
    return this.chat.getHistory(user, id, ChatChannel.INTERNAL, query);
  }

  @Post('projects/:id/internal-messages')
  @ApiOperation({ summary: 'Send to the internal channel' })
  sendInternalMessage(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: SendMessageDto,
  ) {
    return this.chat.sendMessage(user, id, ChatChannel.INTERNAL, dto);
  }

  // ----- Attachments -----

  @Post('projects/:id/chat/attachments')
  @ApiOperation({ summary: 'Upload a chat attachment, then reference its id when sending' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
  })
  @UseInterceptors(FileInterceptor('file'))
  uploadAttachment(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @UploadedFile() file: UploadedChatFile,
  ) {
    return this.chat.uploadAttachment(user, id, file);
  }

  @Get('projects/:id/chat/attachments/:attachmentId')
  @ApiOperation({ summary: 'Download a chat attachment (access-checked; held files are hidden)' })
  async downloadAttachment(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
  ): Promise<StreamableFile> {
    const file = await this.chat.getAttachmentFile(user, id, attachmentId);
    return new StreamableFile(createReadStream(file.absolutePath), {
      type: file.fileType,
      disposition: `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
    });
  }

  // ----- Moderation (Supervisor, Support, QQD, Admin) -----

  @Get('portal/messages/held')
  @Roles(Role.SUPERVISOR, Role.SUPPORT, Role.QQD, Role.ADMIN)
  @ApiOperation({ summary: 'Held message queue, oldest first (supervisors: own projects only)' })
  getHeldQueue(@CurrentUser() user: JwtPayload, @Query() query: HeldQueueQueryDto) {
    return this.chat.getHeldQueue(user, query);
  }

  @Get('portal/messages/held/stats')
  @Roles(Role.SUPERVISOR, Role.SUPPORT, Role.QQD, Role.ADMIN)
  @ApiOperation({ summary: 'Held queue size, oldest wait, overdue (15 min+) count and reasons' })
  getHeldStats(@CurrentUser() user: JwtPayload) {
    return this.chat.getHeldStats(user);
  }

  @Post('portal/messages/moderate')
  @HttpCode(HttpStatus.OK)
  @Roles(Role.SUPERVISOR, Role.SUPPORT, Role.QQD, Role.ADMIN)
  @ApiOperation({ summary: 'Approve or remove up to 50 held messages; one result per id' })
  moderateMany(@CurrentUser() user: JwtPayload, @Body() dto: BulkModerateDto, @Req() req: Request) {
    return this.chat.moderateMany(user, dto, req.ip);
  }

  @Post('portal/messages/:id/moderate')
  @HttpCode(HttpStatus.OK)
  @Roles(Role.SUPERVISOR, Role.SUPPORT, Role.QQD, Role.ADMIN)
  @ApiOperation({ summary: 'Approve or remove a held message (audited)' })
  moderate(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ModerateMessageDto,
    @Req() req: Request,
  ) {
    return this.chat.moderate(user, id, dto, req.ip);
  }
}
