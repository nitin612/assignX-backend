import {
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Injectable,
  Param,
  Post,
  Query,
  Res,
  StreamableFile,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiCookieAuth,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Role } from '@prisma/client';
import type { Response } from 'express';
import { CurrentUser, JwtPayload } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import {
  DRAFT_CONTEXT_REQUEST_KEY,
  DraftContext,
  DraftRequestContext,
} from './draft-context.decorator';
import { DRAFT_COOKIE_NAME, hashDraftKey, readDraftKey } from './draft-identity.service';
import { TaskSubmissionService } from './task-submission.service';

export const NOT_SIGNED_IN = 'not signed in';
/** Spec 7.18: a doer or staff account can't submit a client task. */
export const EXPERT_PLATFORM_MESSAGE =
  'This email is already registered on our expert platform. Please use a different email, or contact support if you think this is a mistake.';

/** Spec 1.2 and 1.4: clients, and founders who can use everything. */
const SUBMIT_ROLES: readonly string[] = [Role.CLIENT, Role.FOUNDER];

/** 20 submits per network address per hour: a real client submits a few times a day at most. */
const SUBMIT_LIMIT = { default: { limit: 20, ttl: 60 * 60 * 1000 } };

/**
 * Submit needs a sign-in (spec 1.3), checked exactly like JwtAuthGuard. It also reads the
 * draft key cookie, so a draft started as a guest is found and linked to the account.
 */
@Injectable()
export class SubmitAccessGuard implements CanActivate {
  constructor(private readonly jwtGuard: JwtAuthGuard) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    try {
      await this.jwtGuard.canActivate(context);
    } catch (error) {
      if (error instanceof UnauthorizedException) throw new UnauthorizedException(NOT_SIGNED_IN);
      throw error;
    }
    const user = request.user as JwtPayload | undefined;
    if (!user) throw new UnauthorizedException(NOT_SIGNED_IN);
    if (!SUBMIT_ROLES.includes(user.role)) throw new ForbiddenException(EXPERT_PLATFORM_MESSAGE);

    const key = readDraftKey(request.cookies?.[DRAFT_COOKIE_NAME]);
    const draftContext: DraftRequestContext = {
      user,
      ...(key && { key, keyHash: hashDraftKey(key) }),
    };
    request[DRAFT_CONTEXT_REQUEST_KEY] = draftContext;
    return true;
  }
}

const TASK_FILE_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string', format: 'uuid' },
    name: { type: 'string', example: 'brief.pdf' },
    type: { type: 'string', example: 'application/pdf' },
    sizeBytes: { type: 'integer', example: 52431 },
  },
};

const TASK_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string', format: 'uuid' },
    projectCode: { type: 'string', example: 'AX-3F9A1C' },
    title: {
      type: 'string',
      example: 'Write a 1,500 word blog post about solar panels for homes.',
    },
    status: { type: 'string', example: 'AWAITING_QUOTE' },
    category: { type: 'string', example: 'writing' },
    description: { type: 'string' },
    answers: { type: 'object', additionalProperties: true },
    extraNotes: { type: 'string', nullable: true },
    files: { type: 'array', items: TASK_FILE_SCHEMA },
    timing: { type: 'string', example: '2_3_days' },
    customDate: { type: 'string', format: 'date', nullable: true },
    deadline: {
      type: 'string',
      format: 'date',
      nullable: true,
      example: '2026-12-26',
      description: "The deadline's day as the client sees it",
    },
    deadlineAt: {
      type: 'string',
      format: 'date-time',
      nullable: true,
      example: '2026-12-27T04:59:59.000Z',
      description:
        "The exact moment of the deadline, in UTC. Show it in the viewer's own time zone.",
    },
    clientTimeZone: {
      type: 'string',
      example: 'America/New_York',
      description: 'The time zone the deadline was counted in',
    },
    urgency: { type: 'string', example: 'standard' },
    agreement: {
      type: 'object',
      properties: {
        acceptedAt: { type: 'string', format: 'date-time' },
        termsVersion: { type: 'string', example: '2026-12-01' },
        refundPolicyVersion: { type: 'string', example: '2026-12-01' },
      },
    },
    createdAt: { type: 'string', format: 'date-time' },
  },
};

/** Turning a draft into a task (spec section 7), and the task's files (7.13). */
@ApiTags('Task submission')
@Controller()
export class TaskSubmissionController {
  constructor(private readonly submission: TaskSubmissionService) {}

  @Post('task-drafts/current/submit')
  @UseGuards(SubmitAccessGuard)
  @Throttle(SUBMIT_LIMIT)
  @ApiBearerAuth()
  @ApiCookieAuth(DRAFT_COOKIE_NAME)
  @ApiOperation({
    summary: 'Submit the current draft as a task',
    description:
      'Sign-in required. A visitor first uses POST /auth/request-code, POST /auth/verify-code and, for a ' +
      'new account, POST /auth/register, then calls this with the new access token and the draft cookie. ' +
      'Creates one task with status AWAITING_QUOTE, no supervisor, no budget. Sending it again returns the ' +
      'same task with 200.',
  })
  @ApiBody({
    required: false,
    schema: {
      type: 'object',
      properties: {
        timeZone: {
          type: 'string',
          example: 'America/New_York',
          description:
            "The browser's time zone: Intl.DateTimeFormat().resolvedOptions().timeZone. The deadline is " +
            'counted in it. Missing or unknown: India time (Asia/Kolkata), and submit still works.',
        },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Task created', schema: TASK_SCHEMA })
  @ApiResponse({
    status: 200,
    description: 'Already submitted: the same task',
    schema: TASK_SCHEMA,
  })
  @ApiResponse({
    status: 400,
    description:
      'Some fields are missing or wrong: { message, errors: [{ field, reason }] }. Nothing is saved.',
  })
  @ApiResponse({ status: 401, description: '"not signed in"' })
  @ApiResponse({ status: 403, description: 'A doer or staff account: the expert platform message' })
  @ApiResponse({ status: 404, description: '"draft not found"' })
  @ApiResponse({
    status: 429,
    description: 'More than 20 submits from this network address in an hour',
  })
  @ApiResponse({
    status: 500,
    description: '"could not submit the task, please try again". The draft is kept; submit again.',
  })
  async submit(
    @DraftContext() ctx: DraftRequestContext,
    @Res({ passthrough: true }) res: Response,
    @Body('timeZone') timeZone: unknown,
  ) {
    const result = await this.submission.submit(ctx, res, timeZone);
    res.status(result.created ? HttpStatus.CREATED : HttpStatus.OK);
    return result.task;
  }

  @Post('tasks/:taskId/files/:fileId/link')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Get a download link for one of a task's files",
    description:
      'For the task owner and staff who can open the task. The link works for 15 minutes. url is a ' +
      'path: put the API address in front of it.',
  })
  @ApiOkResponse({
    schema: {
      type: 'object',
      properties: {
        url: { type: 'string', example: '/api/v1/tasks/files/download?token=eyJ...' },
        expiresAt: { type: 'string', format: 'date-time' },
      },
    },
  })
  @ApiResponse({ status: 401, description: 'Not signed in' })
  @ApiResponse({
    status: 404,
    description: '"task not found" (also for someone else\'s task) or "file not found"',
  })
  link(
    @CurrentUser() user: JwtPayload,
    @Param('taskId') taskId: string,
    @Param('fileId') fileId: string,
  ) {
    return this.submission.createFileLink(user, taskId, fileId);
  }

  @Get('tasks/files/download')
  @ApiOperation({
    summary: "Download a task's file with a link token (no sign-in)",
    description: 'Always sent as an attachment, never shown as a page.',
  })
  @ApiQuery({ name: 'token', required: true })
  @ApiProduces('application/octet-stream')
  @ApiOkResponse({ description: 'The file' })
  @ApiResponse({ status: 404, description: '"file not found": wrong, expired or removed' })
  async download(@Query('token') token: unknown, @Res({ passthrough: true }) res: Response) {
    const file = await this.submission.openFileByToken(token);
    // Spec 7.13 with 6.7: download only. attachment() writes a safe Content-Disposition.
    res.attachment(file.name);
    res.set({
      'Content-Type': file.type,
      'Content-Length': String(file.sizeBytes),
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "sandbox; default-src 'none'",
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
    });
    return new StreamableFile(file.stream);
  }
}
