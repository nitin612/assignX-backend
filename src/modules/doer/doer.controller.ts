import {
  CanActivate,
  Controller,
  ExecutionContext,
  ForbiddenException,
  Get,
  Injectable,
  Param,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser, JwtPayload } from '../auth/decorators/current-user.decorator';
import { DoerProjectsQueryDto } from './dto/doer-projects-query.dto';
import { DoerService } from './doer.service';

/**
 * DOER accounts only. Unlike RolesGuard this lets no other role through, founders included:
 * every endpoint here reads the caller's own assignments (docs/specs/doer-work.md 1.1).
 */
@Injectable()
export class DoerOnlyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const user = context.switchToHttp().getRequest<{ user?: JwtPayload }>().user;
    if (user?.role !== Role.DOER) {
      throw new ForbiddenException('Access denied: requires the DOER role');
    }
    return true;
  }
}

@ApiTags('Doer')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, DoerOnlyGuard)
@Controller('doer')
export class DoerController {
  constructor(private readonly doer: DoerService) {}

  @Get('projects')
  @ApiOperation({ summary: "The doer's own work: active or closed assignments" })
  listProjects(@CurrentUser() user: JwtPayload, @Query() query: DoerProjectsQueryDto) {
    return this.doer.listProjects(user.sub, query);
  }

  @Get('projects/:id')
  @ApiOperation({ summary: 'One of the doer’s own assignments (the task page)' })
  getProject(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.doer.getProject(user.sub, id);
  }

  @Get('readiness')
  @ApiOperation({ summary: 'Readiness checklist and offer eligibility' })
  getReadiness(@CurrentUser() user: JwtPayload) {
    return this.doer.getReadiness(user.sub);
  }

  @Get('verification')
  @ApiOperation({ summary: 'Verification state' })
  getVerification(@CurrentUser() user: JwtPayload) {
    return this.doer.getVerification(user.sub);
  }

  @Get('training')
  @ApiOperation({ summary: 'Training modules' })
  listTraining() {
    return this.doer.listTraining();
  }
}
