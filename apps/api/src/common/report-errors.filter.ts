import { ArgumentsHost, Catch, HttpException } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Request } from 'express';
import { captureError } from '../monitoring';

/**
 * Catch-all: reports unexpected errors (anything that is not a deliberate 4xx HttpException) to
 * error monitoring, then lets Nest log it and send its usual response. Registered before the more specific
 * filters so they still handle their own error types.
 */
@Catch()
export class ReportErrorsFilter extends BaseExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    const status = exception instanceof HttpException ? exception.getStatus() : 500;
    if (status >= 500 && host.getType() === 'http') {
      const request = host.switchToHttp().getRequest<Request & { user?: { id?: string } }>();
      const route = (request.route as { path?: string } | undefined)?.path ?? request.path;
      captureError(exception, { userId: request.user?.id, method: request.method, route });
    } else if (status >= 500) {
      captureError(exception);
    }
    super.catch(exception, host);
  }
}
