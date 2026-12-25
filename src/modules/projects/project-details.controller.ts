import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { CurrentUser, JwtPayload } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { TASK_CATEGORIES } from '../task-drafts/task-form.catalog';
import { ProjectDetails, ProjectDetailsService } from './project-details.service';

const text: SchemaObject = { type: 'string' };
const optionalText: SchemaObject = { type: 'string', nullable: true };
const time: SchemaObject = { type: 'string', format: 'date-time' };
const optionalTime: SchemaObject = { type: 'string', format: 'date-time', nullable: true };
const notYet: SchemaObject = {
  type: 'object',
  nullable: true,
  example: null,
  description: 'Always null for now',
};

/** Documentation of ProjectDetails, also the answer of the create and edit requests. */
export const PROJECT_DETAILS_SCHEMA: SchemaObject = {
  type: 'object',
  properties: {
    id: { type: 'string', format: 'uuid' },
    code: { type: 'string', example: 'AX-4B9F21' },
    title: text,
    status: {
      type: 'string',
      enum: [
        'awaiting_quote',
        'awaiting_payment',
        'in_progress',
        'in_review',
        'delivered',
        'completed',
        'cancelled',
      ],
    },
    statusLabel: { type: 'string', example: 'Preparing your quote' },
    category: {
      type: 'object',
      properties: {
        slug: { type: 'string', enum: TASK_CATEGORIES.map((c) => c.slug) },
        name: { type: 'string', example: 'Writing & Content' },
      },
    },
    brief: {
      type: 'object',
      properties: {
        description: text,
        extraNotes: optionalText,
        answers: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              key: { type: 'string', example: 'tone' },
              label: { type: 'string', example: 'Tone' },
              value: { description: 'Text, a number or a list of texts', example: 'Formal' },
            },
          },
        },
        urgency: { type: 'string', enum: ['STANDARD', 'EXPRESS', 'URGENT'] },
        timing: { type: 'string', enum: ['none', '24h', '2_3_days', '1_week', 'custom'] },
        customDate: { type: 'string', format: 'date', nullable: true },
        deadlineUtc: { ...optionalTime, description: 'The exact moment, the same for everyone' },
        clientTimeZone: { ...optionalText, example: 'Asia/Kolkata' },
        attachments: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', format: 'uuid' },
              fileName: text,
              mimeType: { type: 'string', example: 'application/pdf' },
              sizeBytes: { type: 'integer' },
              createdAt: time,
            },
          },
        },
        agreement: {
          type: 'object',
          properties: {
            acceptedAt: optionalTime,
            termsVersion: optionalText,
            refundPolicyVersion: optionalText,
          },
        },
      },
    },
    quote: {
      type: 'object',
      nullable: true,
      properties: {
        amountMinor: { type: 'integer' },
        currency: { type: 'string', example: 'INR' },
        note: optionalText,
        expiresAt: optionalTime,
        expired: { type: 'boolean' },
        version: { type: 'integer' },
      },
    },
    payment: notYet,
    progress: notYet,
    delivery: notYet,
    completion: notYet,
    cancellation: {
      type: 'object',
      nullable: true,
      properties: { cancelledAt: optionalTime, reason: optionalText },
    },
    allowedActions: { type: 'array', items: { type: 'string', enum: ['edit', 'cancel'] } },
    hasUnread: { type: 'boolean' },
    createdAt: time,
    updatedAt: time,
  },
};

@ApiTags('Projects')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('projects')
export class ProjectDetailsController {
  constructor(private readonly details: ProjectDetailsService) {}

  // This path also matches any single word, such as /projects/files. ProjectsModule registers
  // this controller last, so a fixed path in another controller is always tried first.
  @Get(':idOrCode')
  @ApiOperation({ summary: 'Open one task by its id or AX code' })
  @ApiParam({ name: 'idOrCode', example: 'AX-4B9F21', description: 'Upper or lower case' })
  @ApiOkResponse({ schema: PROJECT_DETAILS_SCHEMA })
  @ApiResponse({ status: 401, description: 'Not signed in' })
  @ApiResponse({ status: 403, description: 'Access denied (doer)' })
  @ApiResponse({ status: 404, description: "Task not found, or not the caller's to open" })
  open(
    @CurrentUser() user: JwtPayload,
    @Param('idOrCode') idOrCode: string,
  ): Promise<ProjectDetails> {
    return this.details.getDetails(user, idOrCode);
  }
}
