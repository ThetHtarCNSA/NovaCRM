import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { ApiErrorBody, ApiErrorDetails } from '@novacrm/shared';
import { type MessageKey, translateAll } from '../i18n/messages';
import { AppError } from './app-error';

/**
 * Turns every error into the one JSON error shape of the API:
 * `{ code, message: { ja, en }, details }` (see ApiErrorBody). The message is
 * always given in both product languages, so clients pick the one they show.
 * Unknown errors become a generic 500 so internal details never reach the client.
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  constructor(private readonly adapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const { httpAdapter } = this.adapterHost;

    let status: number;
    let body: ApiErrorBody;

    if (exception instanceof AppError) {
      status = exception.status;
      body = toErrorBody(exception);
    } else if (exception instanceof HttpException) {
      // Framework errors (unknown route, body parser, …): same shape, no internals.
      status = exception.getStatus();
      body = errorBody(status === HttpStatus.NOT_FOUND ? 'NOT_FOUND' : 'REQUEST_FAILED');
    } else {
      this.logger.error(exception instanceof Error ? exception.stack : String(exception));
      status = HttpStatus.INTERNAL_SERVER_ERROR;
      body = errorBody('INTERNAL_ERROR');
    }

    httpAdapter.reply(ctx.getResponse(), body, status);
  }
}

function errorBody(code: MessageKey, details: ApiErrorDetails | null = null): ApiErrorBody {
  return { code, message: translateAll(code), details };
}

export function toErrorBody(error: AppError): ApiErrorBody {
  const details: ApiErrorDetails = { ...error.details };
  if (error.fieldErrors.length > 0) {
    details.fields = error.fieldErrors.map((f) => ({
      path: f.path,
      code: f.code,
      message: f.message ?? translateAll(f.code, f.params),
    }));
  }
  return {
    code: error.code,
    message: translateAll(error.code, error.params),
    details: Object.keys(details).length > 0 ? details : null,
  };
}
