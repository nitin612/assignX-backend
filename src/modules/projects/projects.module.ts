import { Module } from '@nestjs/common';
import { PrismaModule } from '../../database/prisma/prisma.module';
import { AuthModule } from '../auth/auth.module';
import { ChatModule } from '../chat/chat.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ProjectAccessService } from './project-access.service';
import { ProjectCancelController } from './project-cancel.controller';
import { ProjectCancelService } from './project-cancel.service';
import { ProjectCreateController } from './project-create.controller';
import { ProjectCreateService } from './project-create.service';
import { ProjectDetailsController } from './project-details.controller';
import { ProjectDetailsService } from './project-details.service';
import { ProjectEditController } from './project-edit.controller';
import { ProjectEditService } from './project-edit.service';
import { ProjectFilesController } from './project-files.controller';
import { ProjectFilesService } from './project-files.service';
import { ProjectStorageService } from './project-storage.service';
import { ProjectsListController } from './projects-list.controller';
import { ProjectsListService } from './projects-list.service';
import { UploadCleanupService } from './upload-cleanup.service';

/**
 * A client's tasks (spec docs/specs/work.md). Set up by AD-12 with every controller and
 * service the later tickets fill in (AD-13 files, AD-14 create, AD-15 list, AD-16 edit,
 * AD-17 cancel, AD-18 clean-up), so they do not need to edit this file.
 */
@Module({
  imports: [PrismaModule, AuthModule, ChatModule, NotificationsModule],
  controllers: [
    ProjectFilesController,
    ProjectCreateController,
    ProjectsListController,
    ProjectEditController,
    ProjectCancelController,
    // Last: its GET :idOrCode would otherwise answer for fixed paths such as /projects/files.
    ProjectDetailsController,
  ],
  providers: [
    ProjectAccessService,
    ProjectDetailsService,
    ProjectFilesService,
    ProjectStorageService,
    ProjectCreateService,
    ProjectsListService,
    ProjectEditService,
    ProjectCancelService,
    UploadCleanupService,
  ],
  exports: [ProjectAccessService],
})
export class ProjectsModule {}
