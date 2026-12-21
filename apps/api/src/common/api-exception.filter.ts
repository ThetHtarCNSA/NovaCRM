import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { localeFromAcceptLanguage, translate } from '../i18n/messages';
import { AppError } from './app-error';
import type { HttpRequest } from './http';

export interface ApiErrorBody {
  statusCode: number;
  code: string;
  message: string;
  errors?: { path: string; code: string; message: string }[];
}

/**
 * Turns every error into JSON. AppErrors get a translated message
 * (Accept-Language: ja | en, default ja). Unknown errors become a generic 500
 * so internal details never reach the client.
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  constructor(private readonly adapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<HttpRequest>();
    const locale = localeFromAcceptLanguage(request.headers['accept-language']);
    const { httpAdapter } = this.adapterHost;

    let status: number;
    let body: unknown;

    if (exception instanceof AppError) {
      status = exception.status;
      const error: ApiErrorBody = {
        statusCode: status,
        code: exception.code,
        message: translate(locale, exception.code, exception.params),
      };
      if (exception.fieldErrors.length > 0) {
        error.errors = exception.fieldErrors.map((f) => ({
          path: f.path,
          code: f.code,
          message: translate(locale, f.code, f.params),
        }));
      }
      body = error;
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      body =
        status === HttpStatus.NOT_FOUND
          ? { statusCode: status, code: 'NOT_FOUND', message: translate(locale, 'NOT_FOUND') }
          : exception.getResponse();
    } else {
      this.logger.error(exception instanceof Error ? exception.stack : String(exception));
      status = HttpStatus.INTERNAL_SERVER_ERROR;
      body = {
        statusCode: status,
        code: 'INTERNAL_ERROR',
        message: translate(locale, 'INTERNAL_ERROR'),
      } satisfies ApiErrorBody;
    }

    httpAdapter.reply(ctx.getResponse(), body, status);
  }
}
