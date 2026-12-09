import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { Logger } from 'pino';
import type { Problem } from '@fsm/contracts';
import { ApiError, RequestValidationError } from './api-error.js';
import { currentRequestId } from './request-context.js';

const TITLES: Record<number, string> = {
  400: 'Bad request',
  401: 'Not authenticated',
  403: 'Not permitted',
  404: 'Not found',
  405: 'Method not allowed',
  409: 'Conflict',
  412: 'Precondition failed',
  413: 'Payload too large',
  415: 'Unsupported media type',
  422: 'Validation failed',
  429: 'Too many requests',
  500: 'Internal server error',
  503: 'Service unavailable',
};

const DEFAULT_CODES: Record<number, string> = {
  400: 'bad_request',
  401: 'unauthenticated',
  403: 'forbidden',
  404: 'not_found',
  413: 'payload_too_large',
  415: 'unsupported_media_type',
  429: 'rate_limited',
};

/**
 * Renders every error as application/problem+json (PRD 9.3). Unexpected errors become an opaque
 * 500 carrying only the correlation id; stack traces and messages are logged, never returned.
 */
@Catch()
export class ProblemFilter implements ExceptionFilter {
  constructor(private readonly logger: Logger) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const req = http.getRequest<Request & { id?: string }>();
    const res = http.getResponse<Response>();
    const correlationId = req.id ?? currentRequestId() ?? 'unknown';

    let status = 500;
    let code = 'internal_error';
    let detail: string | undefined;
    let errors: Problem['errors'];
    let extensions: Record<string, unknown> | undefined;

    if (exception instanceof ApiError) {
      ({ status, code, detail, extensions } = exception);
    } else if (exception instanceof RequestValidationError) {
      status = 422;
      code = 'validation_failed';
      detail = 'One or more fields are invalid.';
      errors = exception.issues;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      if (status === 400 && exception.cause instanceof SyntaxError) {
        // Body parser failure; do not echo parser internals.
        code = 'malformed_json';
        detail = 'Request body is not valid JSON.';
      } else {
        code = status === 404 ? 'route_not_found' : (DEFAULT_CODES[status] ?? 'http_error');
        // Framework messages are safe for 4xx only.
        detail = status < 500 ? exception.message : undefined;
      }
    }

    if (status >= 500) {
      this.logger.error({ err: exception, requestId: correlationId }, 'request failed');
    }

    const body: Problem & Record<string, unknown> = {
      ...extensions,
      type: `urn:fsm:problem:${code}`,
      title: TITLES[status] ?? 'Error',
      status,
      code,
      correlation_id: correlationId,
      ...(detail ? { detail } : {}),
      ...(errors ? { errors } : {}),
    };
    if (!res.headersSent) {
      res.status(status).type('application/problem+json').send(JSON.stringify(body));
    }
  }
}
