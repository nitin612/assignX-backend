import { Body, Controller, HttpCode, HttpStatus, Param, Post, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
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
import { CancelProjectDto } from './dto/cancel-project.dto';
import { CancelledTask, ProjectCancelService } from './project-cancel.service';

@ApiTags('Projects')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.CLIENT)
@Controller('projects')
export class ProjectCancelController {
  constructor(private readonly cancellation: ProjectCancelService) {}

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel my task before it is paid. This cannot be undone.' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({
    description: 'Cancelled now, or already cancelled by the client before',
    schema: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        status: { type: 'string', enum: ['cancelled'] },
        statusLabel: { type: 'string', example: 'Cancelled' },
        cancelledAt: { type: 'string', format: 'date-time' },
      },
    },
  })
  @ApiResponse({ status: 400, description: 'Reason too long, or an unknown field' })
  @ApiResponse({ status: 401, description: 'Not signed in' })
  @ApiResponse({ status: 403, description: 'Access denied (staff and doers)' })
  @ApiResponse({ status: 404, description: "Task not found, or another client's task" })
  @ApiResponse({ status: 409, description: 'A payment started in the last 15 minutes is open' })
  @ApiResponse({
    status: 422,
    description: 'Code CANCEL_NOT_ALLOWED: the task is paid or past the point of cancelling',
  })
  cancel(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: CancelProjectDto,
  ): Promise<CancelledTask> {
    return this.cancellation.cancel(user, id, body.reason);
  }
}
