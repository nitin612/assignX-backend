import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { redactUrl } from '../interceptors/logging.interceptor';
import { redactSensitive } from '../utils/redact.util';

interface ErrorResponse {
  success: false;
  statusCode: number;
  /** A fixed name for this problem, so the app can tell it apart (e.g. CANCEL_NOT_ALLOWED). */
  code?: string;
  message: string;
  error: string;
  path: string;
  timestamp: string;
  requestId?: string;
  retryAfter?: number;
  /** Per-field problems, when the exception carries them (e.g. task drafts: { field, reason }). */
  errors?: FieldProblem[];
}

interface FieldProblem {
  field: string;
  reason: string;
}

/** Keeps only well-formed { field, reason } entries, as plain strings. */
function fieldProblems(value: unknown): FieldProblem[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const problems = value
    .filter(
      (e): e is FieldProblem =>
        typeof e === 'object' &&
        e !== null &&
        typeof (e as FieldProblem).field === 'string' &&
        typeof (e as FieldProblem).reason === 'string',
    )
    .map((e) => ({ field: e.field, reason: e.reason }));
  return problems.length > 0 ? problems : undefined;
}

const ERROR_CODE = /^[A-Z0-9_]{1,64}$/;

/**
 * The code of a request we refused on purpose: `new XException({ message, code })`. Never the
 * code of an unexpected error: a server error, or a Prisma or system error passed as the body.
 */
function errorCode(status: number, body: object): string | undefined {
  if (status >= 500 || body instanceof Error) return undefined;
  const { code } = body as { code?: unknown };
  return typeof code === 'string' && ERROR_CODE.test(code) ? code : undefined;
}

/**
 * The status of a request body that Express could not read: too large, a wrong charset or
 * compression. Nest passes these on as plain errors with `expose` and a 4xx `status`.
 */
function unreadableBodyStatus(exception: unknown): number | undefined {
  if (!(exception instanceof Error)) return undefined;
  const { status, expose, type } = exception as {
    status?: unknown;
    expose?: unknown;
    type?: unknown;
  };
  return expose === true &&
    typeof type === 'string' &&
    typeof status === 'number' &&
    status >= 400 &&
    status < 500
    ? status
    : undefined;
}

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();
    const requestId = (request.headers['x-request-id'] as string) || undefined;

    const errorResponse = this.buildErrorResponse(exception, request.url, requestId);

    // 429 responses carry a retry-after value (PRD §18.7)
    if (
      exception instanceof HttpException &&
      errorResponse.statusCode === HttpStatus.TOO_MANY_REQUESTS
    ) {
      const body = exception.getResponse();
      const retryAfter =
        typeof body === 'object' && body !== null
          ? (body as Record<string, unknown>).retryAfter
          : undefined;
      if (typeof retryAfter === 'number') {
        response.setHeader('Retry-After', String(retryAfter));
        errorResponse.retryAfter = retryAfter;
      }
    }

    // Log unexpected errors with safe context
    if (errorResponse.statusCode >= 500) {
      this.logger.error(
        {
          message: 'Unexpected server error',
          statusCode: errorResponse.statusCode,
          path: redactUrl(errorResponse.path),
          requestId,
          error: exception instanceof Error ? redactSensitive(exception.message) : 'Unknown error',
        },
        exception instanceof Error && exception.stack
          ? redactSensitive(exception.stack)
          : undefined,
      );
    }

    response.status(errorResponse.statusCode).json(errorResponse);
  }

  private buildErrorResponse(exception: unknown, path: string, requestId?: string): ErrorResponse {
    // NestJS HTTP exceptions (includes validation errors)
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const exceptionResponse = exception.getResponse();

      let message: string;
      let errors: FieldProblem[] | undefined;
      let code: string | undefined;
      if (typeof exceptionResponse === 'object' && exceptionResponse !== null) {
        const resp = exceptionResponse as Record<string, unknown>;
        errors = fieldProblems(resp.errors);
        code = errorCode(status, exceptionResponse);
        if (Array.isArray(resp.message)) {
          message = resp.message.join('; ');
        } else if (typeof resp.message === 'string') {
          message = resp.message;
        } else {
          message = exception.message;
        }
      } else {
        message = exception.message;
      }

      return {
        success: false,
        statusCode: status,
        ...(code && { code }),
        message,
        error: HttpStatus[status] || 'Error',
        path,
        timestamp: new Date().toISOString(),
        ...(requestId && { requestId }),
        ...(errors && { errors }),
      };
    }

    // Prisma known request errors
    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      return this.handlePrismaError(exception, path, requestId);
    }

    // Prisma initialization error (connection failure)
    if (exception instanceof Prisma.PrismaClientInitializationError) {
      return {
        success: false,
        statusCode: HttpStatus.SERVICE_UNAVAILABLE,
        message: 'Service temporarily unavailable',
        error: 'SERVICE_UNAVAILABLE',
        path,
        timestamp: new Date().toISOString(),
        ...(requestId && { requestId }),
      };
    }

    // Prisma validation error
    if (exception instanceof Prisma.PrismaClientValidationError) {
      return {
        success: false,
        statusCode: HttpStatus.BAD_REQUEST,
        message: 'Invalid data provided',
        error: 'BAD_REQUEST',
        path,
        timestamp: new Date().toISOString(),
        ...(requestId && { requestId }),
      };
    }

    const bodyStatus = unreadableBodyStatus(exception);
    if (bodyStatus !== undefined) {
      return {
        success: false,
        statusCode: bodyStatus,
        message:
          bodyStatus === 413 ? 'The request is too large' : 'The request body could not be read',
        error: HttpStatus[bodyStatus] || 'Error',
        path,
        timestamp: new Date().toISOString(),
        ...(requestId && { requestId }),
      };
    }

    // Unknown/unexpected errors — never expose internals
    return {
      success: false,
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'An unexpected error occurred',
      error: 'INTERNAL_SERVER_ERROR',
      path,
      timestamp: new Date().toISOString(),
      ...(requestId && { requestId }),
    };
  }

  private handlePrismaError(
    exception: Prisma.PrismaClientKnownRequestError,
    path: string,
    requestId?: string,
  ): ErrorResponse {
    const base = {
      success: false as const,
      path,
      timestamp: new Date().toISOString(),
      ...(requestId && { requestId }),
    };

    switch (exception.code) {
      case 'P2002':
        return {
          ...base,
          statusCode: HttpStatus.CONFLICT,
          message: 'A record with this value already exists',
          error: 'CONFLICT',
        };
      case 'P2025':
        return {
          ...base,
          statusCode: HttpStatus.NOT_FOUND,
          message: 'Record not found',
          error: 'NOT_FOUND',
        };
      case 'P2003':
        return {
          ...base,
          statusCode: HttpStatus.BAD_REQUEST,
          message: 'Related record not found',
          error: 'BAD_REQUEST',
        };
      default:
        return {
          ...base,
          statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
          message: 'A database error occurred',
          error: 'INTERNAL_SERVER_ERROR',
        };
    }
  }
}
