import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  UseGuards,
  UseInterceptors,
  UploadedFile,
  Req,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiBearerAuth,
  ApiConsumes,
  ApiBody,
} from '@nestjs/swagger';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Request } from 'express';
import { WorkService } from './work.service';
import { CreateWorkRequestDto } from './dto/create-work-request.dto';
import { QuickCreateWorkDto } from './dto/quick-create-work.dto';
import { UpdateDraftDto } from './dto/update-draft.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser, JwtPayload } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { isSessionActive } from '../auth/utils/session.util';
import { PrismaService } from '../../database/prisma/prisma.service';

@ApiTags('Work')
@Controller('work')
export class WorkController {
  constructor(
    private readonly workService: WorkService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  @Public()
  @Get('templates')
  @ApiOperation({ summary: 'Get quick inspiration prompt templates for Step 1' })
  @ApiResponse({ status: 200, description: 'List of prompt inspiration templates' })
  getTemplates() {
    return this.workService.getTemplates();
  }

  @Public()
  @Get('categories')
  @ApiOperation({ summary: 'Get categories with assigned domain lead supervisor cards' })
  @ApiResponse({ status: 200, description: 'List of categories and supervisor details' })
  async getCategories() {
    return await this.workService.getCategories();
  }

  @Post('attachments/upload')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Upload file attachment for work request' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
        },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file'))
  async uploadAttachment(@UploadedFile() file: any) {
    return await this.workService.handleFileUpload(file);
  }

  @Post('requests')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create new work request or save as draft' })
  @ApiResponse({ status: 201, description: 'Work request created successfully' })
  async createWorkRequest(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateWorkRequestDto,
  ) {
    return await this.workService.createWorkRequest(user.sub, dto);
  }

  @Public()
  @Post('requests/quick')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Quick create work request (guest auto-registration or authenticated user)',
  })
  @ApiResponse({ status: 201, description: 'Project created with optional auth tokens' })
  async quickCreate(@Req() req: Request, @Body() dto: QuickCreateWorkDto) {
    let currentUser: JwtPayload | undefined = undefined;

    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.split(' ')[1];
      try {
        const secret = this.configService.get<string>(
          'JWT_SECRET',
          'super-secret-assignx-jwt-key-2026',
        );
        const payload = await this.jwtService.verifyAsync(token, { secret });
        // A signed-out session falls back to guest mode, like an invalid token.
        if (!(await isSessionActive(this.prisma, payload))) {
          throw new Error('session signed out');
        }
        currentUser = {
          sub: payload.sub,
          email: payload.email,
          role: payload.role,
          fullName: payload.fullName,
        };
      } catch {
        // Fallback to guest mode
      }
    }

    return await this.workService.quickCreate(dto, currentUser);
  }

  @Get('drafts')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List user work request drafts' })
  @ApiResponse({ status: 200, description: 'List of draft projects' })
  async getDrafts(@CurrentUser() user: JwtPayload) {
    return await this.workService.getDrafts(user.sub);
  }

  @Get('requests/:id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get full project review details by ID or ProjectCode' })
  @ApiResponse({ status: 200, description: 'Project details and current status' })
  async getWorkRequest(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ) {
    return await this.workService.getWorkRequest(user.sub, id);
  }

  @Put('drafts/:id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update or submit a draft work request' })
  @ApiResponse({ status: 200, description: 'Draft updated successfully' })
  async updateDraft(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: UpdateDraftDto,
  ) {
    return await this.workService.updateDraft(user.sub, id, dto);
  }

  @Delete('drafts/:id')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete a draft work request' })
  @ApiResponse({ status: 200, description: 'Draft deleted successfully' })
  async deleteDraft(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
  ) {
    return await this.workService.deleteDraft(user.sub, id);
  }
}

