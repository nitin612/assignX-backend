import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { AuthModule } from '../auth/auth.module';
import { ChatAccessService } from './chat-access.service';
import { ChatRealtimeService } from './chat-realtime.service';
import { ChatScreeningService } from './chat-screening.service';
import { CHAT_ATTACHMENT_MAX_BYTES } from './chat.constants';
import { ChatController } from './chat.controller';
import { ChatGateway } from './chat.gateway';
import { ChatService } from './chat.service';

@Module({
  imports: [
    AuthModule,
    MulterModule.register({ limits: { fileSize: CHAT_ATTACHMENT_MAX_BYTES, files: 1 } }),
  ],
  controllers: [ChatController],
  providers: [
    ChatAccessService,
    ChatScreeningService,
    ChatRealtimeService,
    ChatService,
    ChatGateway,
  ],
  // ChatService.postSystemMessage() is for lifecycle modules (quote, payment, assignment, delivery).
  exports: [ChatService, ChatAccessService],
})
export class ChatModule {}
