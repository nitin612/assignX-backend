import { Body, Controller, Param, Patch, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { CurrentUser, JwtPayload } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { FIELD_ERRORS_SCHEMA } from '../task-drafts/dto/draft.swagger';
import { EDIT_PROJECT_BODY } from './dto/edit-project.swagger';
import { PROJECT_DETAILS_SCHEMA } from './project-details.controller';
import { ProjectDetails } from './project-details.service';
import { ProjectEditService } from './project-edit.service';

@ApiTags('Projects')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.CLIENT)
@Controller('projects')
export class ProjectEditController {
  constructor(private readonly editing: ProjectEditService) {}

  @Patch(':id')
  @ApiOperation({ summary: 'Edit my task until it has a quote' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiBody({ schema: EDIT_PROJECT_BODY })
  @ApiOkResponse({ description: 'The full updated details', schema: PROJECT_DETAILS_SCHEMA })
  @ApiResponse({
    status: 400,
    description: 'Wrong fields, all listed; nothing saved',
    schema: FIELD_ERRORS_SCHEMA,
  })
  @ApiResponse({ status: 401, description: 'Not signed in' })
  @ApiResponse({ status: 403, description: 'Access denied (staff and doers)' })
  @ApiResponse({ status: 404, description: "Task not found, or another client's task" })
  @ApiResponse({ status: 409, description: 'The task has a quote, or is completed or cancelled' })
  edit(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ): Promise<ProjectDetails> {
    return this.editing.edit(user, id, body);
  }
}
