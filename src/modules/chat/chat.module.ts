import { Module } from '@nestjs/common';
import { MulterModule } from '@nestjs/platform-express';
import { AuthModule } from '../auth/auth.module';
import { ChatAccessService } from './chat-access.service';
import { ChatInboxService } from './chat-inbox.service';
import { ChatLifecycleService } from './chat-lifecycle.service';
import { ChatNotifierService } from './chat-notifier.service';
import { ChatSlaService } from './chat-sla.service';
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
    ChatNotifierService,
    ChatSlaService,
    ChatService,
    ChatLifecycleService,
    ChatInboxService,
    ChatGateway,
  ],
  // Lifecycle modules (work, quote, payment, assignment, delivery) call ChatLifecycleService.
  exports: [ChatService, ChatAccessService, ChatLifecycleService],
})
export class ChatModule {}
