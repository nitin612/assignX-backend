import {
  CallHandler,
  Controller,
  Delete,
  ExecutionContext,
  Get,
  HttpCode,
  Injectable,
  NestInterceptor,
  Param,
  PayloadTooLargeException,
  Post,
  Query,
  Res,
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
  ApiCookieAuth,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Observable } from 'rxjs';
import { DraftAccessGuard } from './draft-access.guard';
import { DraftContext, DraftRequestContext } from './draft-context.decorator';
import {
  DraftFilesService,
  FILE_TOO_LARGE,
  MAX_FILE_BYTES,
  UploadedDraftFile,
  refused,
} from './draft-files.service';
import { DRAFT_COOKIE_NAME } from './draft-identity.service';

/** Spec 6.13 / assumption A8: 60 uploads per network address per hour. */
const UPLOAD_LIMIT = { default: { limit: 60, ttl: 60 * 60 * 1000 } };

const FileUpload = FileInterceptor('file', {
  limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 0 },
});

/** Reads the one "file" field (25 MB at most) and turns "too large" into the spec's 400 (6.9). */
@Injectable()
class DraftFileUploadInterceptor implements NestInterceptor {
  private readonly upload = new FileUpload();

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    try {
      return await this.upload.intercept(context, next);
    } catch (error) {
      if (error instanceof PayloadTooLargeException) throw refused(FILE_TOO_LARGE);
      throw error;
    }
  }
}

const FILE_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string', format: 'uuid' },
    name: { type: 'string', example: 'brief.pdf' },
    type: { type: 'string', example: 'application/pdf' },
    sizeBytes: { type: 'integer', example: 52431 },
    addedAt: { type: 'string', format: 'date-time' },
  },
};

/**
 * Files on the current person's draft (spec section 6). Sign-in is optional (DraftAccessGuard),
 * except the download, which needs only its short-lived token.
 */
@ApiTags('Task draft files')
@Controller('task-drafts')
export class DraftFilesController {
  constructor(private readonly files: DraftFilesService) {}

  @Post('current/files')
  @UseGuards(DraftAccessGuard)
  @Throttle(UPLOAD_LIMIT)
  @UseInterceptors(DraftFileUploadInterceptor)
  @ApiBearerAuth()
  @ApiCookieAuth(DRAFT_COOKIE_NAME)
  @ApiOperation({
    summary: 'Add a file to the current draft',
    description:
      'At most 8 files, 25 MB each, 100 MB together. Accepted: pdf, doc, docx, txt, md, rtf, csv, xls, xlsx, ' +
      'ppt, pptx, png, jpg, jpeg, webp, gif, svg, fig, sketch, ai, psd, mp4, mov, webm, mp3, wav, m4a, aac, ' +
      'zip, json, yaml, yml. Names over 200 characters are shortened, keeping the extension.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiResponse({ status: 201, description: 'File added', schema: FILE_SCHEMA })
  @ApiResponse({ status: 400, description: 'A limit is broken, or "not a supported file type"' })
  @ApiResponse({ status: 403, description: 'Signed in, but not a client ("access denied")' })
  @ApiResponse({ status: 404, description: '"draft not found"' })
  @ApiResponse({
    status: 429,
    description: 'More than 60 uploads from this network address in an hour',
  })
  @ApiResponse({ status: 503, description: '"could not save the file, please try again"' })
  add(
    @DraftContext() ctx: DraftRequestContext,
    @UploadedFile() file: UploadedDraftFile | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.files.add(ctx, file, res);
  }

  @Get('current/files')
  @UseGuards(DraftAccessGuard)
  @ApiBearerAuth()
  @ApiCookieAuth(DRAFT_COOKIE_NAME)
  @ApiOperation({ summary: "List the current draft's files" })
  @ApiOkResponse({ schema: { type: 'array', items: FILE_SCHEMA } })
  @ApiResponse({ status: 404, description: '"draft not found"' })
  list(@DraftContext() ctx: DraftRequestContext) {
    return this.files.list(ctx);
  }

  @Post('current/files/:fileId/link')
  @HttpCode(200)
  @UseGuards(DraftAccessGuard)
  @ApiBearerAuth()
  @ApiCookieAuth(DRAFT_COOKIE_NAME)
  @ApiOperation({
    summary: 'Get a download link for one file',
    description:
      'The link works for 15 minutes. url is a path: put the API address in front of it.',
  })
  @ApiOkResponse({
    schema: {
      type: 'object',
      properties: {
        url: { type: 'string', example: '/api/v1/task-drafts/files/download?token=eyJ...' },
        expiresAt: { type: 'string', format: 'date-time' },
      },
    },
  })
  @ApiResponse({ status: 404, description: '"draft not found" or "file not found"' })
  link(@DraftContext() ctx: DraftRequestContext, @Param('fileId') fileId: string) {
    return this.files.createLink(ctx, fileId);
  }

  @Get('files/download')
  @ApiOperation({
    summary: 'Download a file with a link token (no sign-in)',
    description: 'Always sent as an attachment, never shown as a page.',
  })
  @ApiQuery({ name: 'token', required: true })
  @ApiProduces('application/octet-stream')
  @ApiOkResponse({ description: 'The file' })
  @ApiResponse({ status: 404, description: '"file not found": wrong, expired or removed' })
  async download(@Query('token') token: unknown, @Res({ passthrough: true }) res: Response) {
    const file = await this.files.openByToken(token);
    // Spec 6.7: download only. attachment() writes a safe Content-Disposition for any name.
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

  @Delete('current/files/:fileId')
  @UseGuards(DraftAccessGuard)
  @ApiBearerAuth()
  @ApiCookieAuth(DRAFT_COOKIE_NAME)
  @ApiOperation({ summary: 'Remove a file from the current draft (also deleted from storage)' })
  @ApiOkResponse({
    schema: { type: 'object', properties: { deleted: { type: 'boolean', example: true } } },
  })
  @ApiResponse({ status: 404, description: '"draft not found" or "file not found"' })
  remove(
    @DraftContext() ctx: DraftRequestContext,
    @Param('fileId') fileId: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.files.remove(ctx, fileId, res);
  }
}
