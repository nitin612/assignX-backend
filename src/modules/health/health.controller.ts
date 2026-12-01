import { Controller, Get } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { HealthService } from './health.service';

@SkipThrottle()
@ApiTags('Health')
@Controller('health')
export class HealthController {
  constructor(private readonly healthService: HealthService) {}

  @Get()
  @ApiOperation({ summary: 'Application liveness check' })
  @ApiResponse({ status: 200, description: 'Application is running' })
  getLiveness() {
    return this.healthService.getLiveness();
  }

  @Get('ready')
  @ApiOperation({ summary: 'Application readiness check (includes database)' })
  @ApiResponse({ status: 200, description: 'Application and database are ready' })
  @ApiResponse({ status: 503, description: 'Application or database is not ready' })
  getReadiness() {
    return this.healthService.getReadiness();
  }
}
