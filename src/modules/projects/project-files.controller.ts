import {
  BadRequestException,
  CallHandler,
  Controller,
  ExecutionContext,
  Get,
  Header,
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
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { Role } from '@prisma/client';
import type { Request, Response } from 'express';
import { Observable } from 'rxjs';
import { CurrentUser, JwtPayload } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { FILE_TOO_LARGE, MAX_FILE_BYTES, refused } from '../task-drafts/draft-files.service';
import {
  IncomingFile,
  ProjectFilesService,
  TaskFileLink,
  TaskFiles,
  UploadedTaskFile,
} from './project-files.service';

/** One text field is let in, only so that the answer can name it (work spec 2.3). */
const FileUpload = FileInterceptor('file', {
  limits: { fileSize: MAX_FILE_BYTES, files: 1, fields: 1, fieldSize: 1024 },
});

/** Reads the one "file" field, 25 MB at most, and refuses anything else (work spec 4.9). */
@Injectable()
class TaskFileUploadInterceptor implements NestInterceptor {
  private readonly upload = new FileUpload();

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const checked: CallHandler = {
      handle: () => {
        const body: unknown = context.switchToHttp().getRequest<Request>().body;
        const [field] = Object.keys(body ?? {});
        if (field !== undefined) {
          const reason = `property ${field} should not exist`;
          throw new BadRequestException({ message: reason, errors: [{ field, reason }] });
        }
        return next.handle();
      },
    };
    try {
      return await this.upload.intercept(context, checked);
    } catch (error) {
      if (error instanceof PayloadTooLargeException) throw refused(FILE_TOO_LARGE);
      throw error;
    }
  }
}

const NO_FILES: SchemaObject = {
  type: 'array',
  items: { type: 'object' },
  example: [],
  description: 'Always empty for now',
};

/** Upload, list and download task files (work spec section 4). */
@ApiTags('Project files')
@Controller('projects')
export class ProjectFilesController {
  constructor(private readonly files: ProjectFilesService) {}

  @Post('files')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.CLIENT)
  @UseInterceptors(TaskFileUploadInterceptor)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Upload one file for a new or edited task',
    description:
      'Send the id of the answer in fileIds when creating or editing a task. At most 25 MB. ' +
      'Accepted: pdf, doc, docx, txt, md, rtf, csv, xls, xlsx, ppt, pptx, png, jpg, jpeg, webp, gif, ' +
      'svg, fig, sketch, ai, psd, mp4, mov, webm, mp3, wav, m4a, aac, zip, json, yaml, yml. Names ' +
      'over 200 characters are shortened, keeping the extension.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiCreatedResponse({
    schema: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        name: { type: 'string', example: 'brief.pdf' },
        type: { type: 'string', example: 'application/pdf' },
        sizeBytes: { type: 'integer', example: 52431 },
        addedAt: { type: 'string', format: 'date-time' },
      },
    },
  })
  @ApiResponse({ status: 400, description: 'Too large, or "not a supported file type"' })
  @ApiResponse({ status: 401, description: 'Not signed in' })
  @ApiResponse({ status: 403, description: 'Access denied (staff and doers)' })
  @ApiResponse({ status: 429, description: 'More than 60 uploads by this client in an hour' })
  @ApiResponse({ status: 503, description: '"could not save the file, please try again"' })
  upload(
    @CurrentUser() user: JwtPayload,
    @UploadedFile() file: IncomingFile | undefined,
  ): Promise<UploadedTaskFile> {
    return this.files.upload(user.sub, file);
  }

  @Get('files/download')
  @ApiOperation({
    summary: 'Download a file with a link token (no sign-in)',
    description: 'Always sent as an attachment, never shown as a page.',
  })
  @ApiQuery({ name: 'token', required: true })
  @ApiProduces('application/octet-stream')
  @ApiOkResponse({ description: 'The file' })
  @ApiResponse({ status: 404, description: '"file not found": the file was removed' })
  @ApiResponse({ status: 410, description: '"this link has expired": expired or changed' })
  async download(@Query('token') token: unknown, @Res({ passthrough: true }) res: Response) {
    const file = await this.files.openByToken(token);
    // attachment() writes a safe Content-Disposition for any name.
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

  @Get(':id/files')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "List a task's files, without files sent in chat" })
  @ApiParam({ name: 'id', description: "The task's id or AX code" })
  @ApiOkResponse({
    schema: {
      type: 'object',
      properties: {
        brief: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', format: 'uuid' },
              fileName: { type: 'string', example: 'brief.pdf' },
              mimeType: { type: 'string', example: 'application/pdf' },
              sizeBytes: { type: 'integer', example: 52431 },
              createdAt: { type: 'string', format: 'date-time' },
            },
          },
        },
        snapshots: NO_FILES,
        deliverables: NO_FILES,
        qualityReports: NO_FILES,
      },
    },
  })
  @ApiResponse({ status: 401, description: 'Not signed in' })
  @ApiResponse({ status: 403, description: 'Access denied (doer)' })
  @ApiResponse({ status: 404, description: '"task not found"' })
  list(@CurrentUser() user: JwtPayload, @Param('id') id: string): Promise<TaskFiles> {
    return this.files.list(user, id);
  }

  @Get(':id/files/:fileId')
  @UseGuards(JwtAuthGuard)
  @Header('Cache-Control', 'private, no-store')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Get a download link for one file',
    description:
      'The link works for 15 minutes. url is a path: put the API address in front of it.',
  })
  @ApiParam({ name: 'id', description: "The task's id or AX code" })
  @ApiOkResponse({
    schema: {
      type: 'object',
      properties: {
        url: { type: 'string', example: '/api/v1/projects/files/download?token=eyJ...' },
        expiresAt: { type: 'string', format: 'date-time' },
      },
    },
  })
  @ApiResponse({ status: 401, description: 'Not signed in' })
  @ApiResponse({ status: 403, description: 'Access denied (doer)' })
  @ApiResponse({ status: 404, description: '"task not found" or "file not found"' })
  link(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('fileId') fileId: string,
  ): Promise<TaskFileLink> {
    return this.files.createLink(user, id, fileId);
  }
}
