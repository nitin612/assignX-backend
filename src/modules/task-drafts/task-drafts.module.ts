import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma/prisma.module';
import { AuthModule } from '../auth/auth.module';
import { ChatModule } from '../chat/chat.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ProjectsModule } from '../projects/projects.module';
import { DraftAccessGuard } from './draft-access.guard';
import { DraftCleanupService } from './draft-cleanup.service';
import { DraftFilesController } from './draft-files.controller';
import { DraftFilesService } from './draft-files.service';
import { DraftIdentityService } from './draft-identity.service';
import { DraftStorageService } from './draft-storage.service';
import { DraftsController } from './drafts.controller';
import { DraftsService } from './drafts.service';
import { TaskSubmissionController } from './task-submission.controller';
import { TaskSubmissionService } from './task-submission.service';

/**
 * Task drafts (spec docs/specs/task-drafts.md). Set up by AD-4 with every controller and
 * service the later tickets fill in (AD-5 drafts, AD-6 files, AD-7 submission, AD-8
 * clean-up), so they do not need to edit this file.
 */
@Module({
  imports: [PrismaModule, AuthModule, ChatModule, NotificationsModule, ProjectsModule],
  controllers: [DraftsController, DraftFilesController, TaskSubmissionController],
  providers: [
    DraftAccessGuard,
    DraftIdentityService,
    DraftStorageService,
    DraftsService,
    DraftFilesService,
    TaskSubmissionService,
    DraftCleanupService,
  ],
})
export class TaskDraftsModule {}
