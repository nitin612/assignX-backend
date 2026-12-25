import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { Role } from '@prisma/client';
import { CurrentUser, JwtPayload } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { FIELD_ERRORS_SCHEMA } from '../task-drafts/dto/draft.swagger';
import {
  DEFAULT_PAGE_SIZE,
  LIST_FILTERS,
  MAX_PAGE_SIZE,
  MAX_SEARCH_LENGTH,
  parseListQuery,
} from './dto/list-projects.dto';
import { PROJECT_DETAILS_SCHEMA } from './project-details.controller';
import { ProjectList, ProjectsListService } from './projects-list.service';

const details = PROJECT_DETAILS_SCHEMA.properties as Record<string, SchemaObject>;
const count: SchemaObject = { type: 'integer', minimum: 0 };

/** Documentation of ProjectList. Fields shared with the task details have the same shape. */
const PROJECT_LIST_SCHEMA: SchemaObject = {
  type: 'object',
  properties: {
    attention: {
      type: 'object',
      description: 'Counts over all my tasks, whatever the search, filter or page',
      properties: { quotesAwaitingPayment: count, deliveriesAwaitingApproval: count },
    },
    items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: details.id,
          code: details.code,
          title: details.title,
          category: details.category,
          status: details.status,
          statusLabel: details.statusLabel,
          quote: {
            type: 'object',
            nullable: true,
            properties: {
              amountMinor: { type: 'integer' },
              currency: { type: 'string', example: 'INR' },
            },
          },
          deadlineUtc: { type: 'string', format: 'date-time', nullable: true },
          createdAt: details.createdAt,
          updatedAt: details.updatedAt,
          hasUnread: details.hasUnread,
          actionRequired: { type: 'boolean' },
          quickAction: { type: 'string', enum: ['view', 'pay_now', 'review'] },
        },
      },
    },
    page: { type: 'integer', example: 1 },
    pageSize: { type: 'integer', example: DEFAULT_PAGE_SIZE },
    total: { ...count, description: 'All tasks that match the search and the filter' },
  },
};

@ApiTags('Projects')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.CLIENT)
@Controller('projects')
export class ProjectsListController {
  constructor(private readonly projects: ProjectsListService) {}

  @Get()
  @ApiOperation({
    summary: 'List my tasks, with search, status filter and pages',
    description: 'Tasks I have to act on come first, then the most recently changed.',
  })
  @ApiQuery({ name: 'filter', required: false, enum: LIST_FILTERS, description: 'Default: all' })
  @ApiQuery({
    name: 'q',
    required: false,
    schema: { type: 'string', maxLength: MAX_SEARCH_LENGTH },
    description: 'Any part of the title or the AX code, in upper or lower case',
  })
  @ApiQuery({
    name: 'page',
    required: false,
    schema: { type: 'integer', minimum: 1, default: 1 },
  })
  @ApiQuery({
    name: 'pageSize',
    required: false,
    schema: {
      type: 'integer',
      minimum: 1,
      maximum: MAX_PAGE_SIZE,
      default: DEFAULT_PAGE_SIZE,
    },
  })
  @ApiOkResponse({ schema: PROJECT_LIST_SCHEMA })
  @ApiResponse({ status: 400, description: 'A wrong value, named', schema: FIELD_ERRORS_SCHEMA })
  @ApiResponse({ status: 401, description: 'Not signed in' })
  @ApiResponse({ status: 403, description: 'Access denied (staff and doers)' })
  list(
    @CurrentUser() user: JwtPayload,
    // The raw query: parseListQuery checks it and names every wrong value.
    @Query() query: Record<string, unknown>,
  ): Promise<ProjectList> {
    return this.projects.list(user, parseListQuery(query));
  }
}
