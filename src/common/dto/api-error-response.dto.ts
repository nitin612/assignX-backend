import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * Shape of every error response, produced by GlobalExceptionFilter. Use it in
 * `@ApiResponse({ status, type: ApiErrorResponseDto })` so Swagger shows frontend devs exactly
 * what an error looks like.
 */
export class ApiErrorResponseDto {
  @ApiProperty({ example: false, description: 'Always false for errors.' })
  success: false;

  @ApiProperty({ example: 400, description: 'Same as the HTTP status code.' })
  statusCode: number;

  @ApiProperty({
    example: 'credits.capBps must be between 0 and 3000',
    description:
      'Human-readable reason. When several validation rules fail they are joined with "; ". Safe to show to the user.',
  })
  message: string;

  @ApiProperty({ example: 'Bad Request', description: 'HTTP status name.' })
  error: string;

  @ApiProperty({ example: '/api/v1/admin/config/payments', description: 'Request path.' })
  path: string;

  @ApiProperty({
    example: '2026-12-06T10:15:30.000Z',
    description: 'When the error happened (UTC).',
  })
  timestamp: string;

  @ApiPropertyOptional({
    example: '6778d95d-a1ec-4dd7-82b0-27cf8ad4903b',
    description: 'Also sent as the x-request-id header. Quote it when reporting a bug.',
  })
  requestId?: string;

  @ApiPropertyOptional({
    example: 30,
    description: 'Only on 429: seconds to wait before retrying (also in the Retry-After header).',
  })
  retryAfter?: number;
}
