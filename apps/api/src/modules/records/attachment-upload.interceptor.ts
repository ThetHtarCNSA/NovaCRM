import {
  type CallHandler,
  type ExecutionContext,
  HttpException,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { catchError, type Observable, throwError } from 'rxjs';
import { AppError } from '../../common/app-error';
import type { HttpRequest } from '../../common/http';
import { IdParamPipe } from '../../common/id-param.pipe';
import { attachmentTooLarge, AttachmentsService } from './attachments.service';

type UploadRequest = HttpRequest & { params: { objectApiName: string; id: string } };

/**
 * Around the multipart parser of an upload: checks the permission before the
 * file is read, and turns the parser's errors into the API's error shape.
 */
@Injectable()
export class AttachmentUploadInterceptor implements NestInterceptor {
  constructor(private readonly attachments: AttachmentsService) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const request = context.switchToHttp().getRequest<UploadRequest>();
    try {
      // Pipes run after interceptors: validate the id here too.
      const id = new IdParamPipe().transform(request.params.id);
      await this.attachments.assertCanUpload(request.auth!, request.params.objectApiName, id);
    } catch (error) {
      // Read and drop the body, so the client gets the answer, not a reset connection.
      request.resume();
      throw error;
    }
    return next.handle().pipe(
      catchError((error: unknown) =>
        throwError(() => {
          if (!(error instanceof HttpException)) return error;
          return error.getStatus() === 413
            ? attachmentTooLarge()
            : new AppError(400, 'UPLOAD_INVALID');
        }),
      ),
    );
  }
}
