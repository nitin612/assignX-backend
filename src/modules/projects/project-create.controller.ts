import { Body, Controller, Headers, HttpStatus, Post, Res, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiHeader,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Role } from '@prisma/client';
import type { Response } from 'express';
import { CurrentUser, JwtPayload } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { FIELD_ERRORS_SCHEMA } from '../task-drafts/dto/draft.swagger';
import { CREATE_PROJECT_BODY } from './dto/create-project.swagger';
import { ProjectCreateService, REQUEST_KEY_HEADER } from './project-create.service';
import { PROJECT_DETAILS_SCHEMA } from './project-details.controller';
import { ProjectDetails } from './project-details.service';

/** Create a task (work spec section 3). */
@ApiTags('Projects')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.CLIENT)
@Controller('projects')
export class ProjectCreateController {
  constructor(private readonly creation: ProjectCreateService) {}

  @Post()
  @ApiOperation({
    summary: 'Create a task from the task form',
    description:
      'Send a new Idempotency-Key for each submission of the form, and the same key when trying ' +
      'again: within 24 hours it gives the first task, whatever the body, and creates nothing.',
  })
  @ApiHeader({
    name: REQUEST_KEY_HEADER,
    required: false,
    schema: { type: 'string', minLength: 1, maxLength: 200 },
  })
  @ApiBody({ schema: CREATE_PROJECT_BODY })
  @ApiResponse({ status: 201, description: 'The new task', schema: PROJECT_DETAILS_SCHEMA })
  @ApiResponse({
    status: 200,
    description: 'The same key was sent before: the first task',
    schema: PROJECT_DETAILS_SCHEMA,
  })
  @ApiResponse({
    status: 400,
    description: 'Wrong fields, all listed; nothing saved',
    schema: FIELD_ERRORS_SCHEMA,
  })
  @ApiResponse({ status: 401, description: 'Not signed in' })
  @ApiResponse({ status: 403, description: 'Access denied (staff and doers)' })
  @ApiResponse({ status: 429, description: 'More than 20 tasks by this client in an hour' })
  @ApiResponse({
    status: 500,
    description: '"could not create the task, please try again": nothing was saved',
  })
  async create(
    @CurrentUser() user: JwtPayload,
    @Body() body: Record<string, unknown>,
    @Headers(REQUEST_KEY_HEADER) requestKey: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ProjectDetails> {
    const { created, task } = await this.creation.create(user, body, requestKey);
    res.status(created ? HttpStatus.CREATED : HttpStatus.OK);
    return task;
  }
}
