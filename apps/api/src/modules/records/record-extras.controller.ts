import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ATTACHMENT_FORM_FIELD,
  ATTACHMENT_LIMITS,
  type AttachmentListResponse,
  type AttachmentSummary,
  type CreateNoteInput,
  createNoteSchema,
  type NoteListResponse,
  type NoteSummary,
  type RecordHistoryResponse,
  type UpdateNoteInput,
  updateNoteSchema,
} from '@novacrm/shared';
import { AppError } from '../../common/app-error';
import type { HttpRequest, HttpResponse } from '../../common/http';
import { IdParamPipe } from '../../common/id-param.pipe';
import { ZodValidationPipe } from '../../common/zod-validation.pipe';
import { ManualTransaction } from '../../database/manual-transaction.decorator';
import { contentDisposition } from './attachment-file';
import { AttachmentUploadInterceptor } from './attachment-upload.interceptor';
import { AttachmentsService, type UploadedContent } from './attachments.service';
import { NotesService } from './notes.service';
import { RecordHistoryService } from './record-history.service';

/** What belongs to a record: field history, notes and attachments (Milestone 5-D). */
@Controller('records/:objectApiName/:id')
export class RecordExtrasController {
  constructor(
    private readonly history: RecordHistoryService,
    private readonly notes: NotesService,
    private readonly attachments: AttachmentsService,
  ) {}

  /** Newest first. Query: limit (1–100, default 20), cursor, locale. */
  @Get('history')
  listHistory(
    @Param('objectApiName') objectApiName: string,
    @Param('id', IdParamPipe) id: string,
    @Query() query: Record<string, unknown>,
  ): Promise<RecordHistoryResponse> {
    return this.history.list(objectApiName, id, query);
  }

  /** Newest first. Query: limit (1–100, default 20), cursor. */
  @Get('notes')
  listNotes(
    @Param('objectApiName') objectApiName: string,
    @Param('id', IdParamPipe) id: string,
    @Query() query: Record<string, unknown>,
  ): Promise<NoteListResponse> {
    return this.notes.list(objectApiName, id, query);
  }

  @Post('notes')
  createNote(
    @Param('objectApiName') objectApiName: string,
    @Param('id', IdParamPipe) id: string,
    @Body(new ZodValidationPipe(createNoteSchema)) body: CreateNoteInput,
  ): Promise<NoteSummary> {
    return this.notes.create(objectApiName, id, body);
  }

  @Patch('notes/:noteId')
  updateNote(
    @Param('objectApiName') objectApiName: string,
    @Param('id', IdParamPipe) id: string,
    @Param('noteId', IdParamPipe) noteId: string,
    @Body(new ZodValidationPipe(updateNoteSchema)) body: UpdateNoteInput,
  ): Promise<NoteSummary> {
    return this.notes.update(objectApiName, id, noteId, body);
  }

  @Delete('notes/:noteId')
  @HttpCode(204)
  removeNote(
    @Param('objectApiName') objectApiName: string,
    @Param('id', IdParamPipe) id: string,
    @Param('noteId', IdParamPipe) noteId: string,
  ): Promise<void> {
    return this.notes.remove(objectApiName, id, noteId);
  }

  /** Newest first. Query: limit (1–100, default 20), cursor. */
  @Get('attachments')
  listAttachments(
    @Param('objectApiName') objectApiName: string,
    @Param('id', IdParamPipe) id: string,
    @Query() query: Record<string, unknown>,
  ): Promise<AttachmentListResponse> {
    return this.attachments.list(objectApiName, id, query);
  }

  /**
   * multipart/form-data with one file in `file` and the header
   * X-NovaCRM-Upload: 1 (JsonContentTypeMiddleware). The file is held in
   * memory (at most 10 MB) while its permission and type are checked.
   */
  @Post('attachments')
  @ManualTransaction()
  @UseInterceptors(
    AttachmentUploadInterceptor,
    FileInterceptor(ATTACHMENT_FORM_FIELD, {
      // The parser already refuses a file of exactly `fileSize` bytes.
      limits: { fileSize: ATTACHMENT_LIMITS.maxBytes + 1, files: 1, fields: 0, parts: 1 },
      // Browsers send file names in UTF-8.
      defParamCharset: 'utf8',
    }),
  )
  upload(
    @Param('objectApiName') objectApiName: string,
    @Param('id', IdParamPipe) id: string,
    @UploadedFile() file: UploadedContent | undefined,
    @Req() request: HttpRequest,
  ): Promise<AttachmentSummary> {
    if (!file) throw new AppError(400, 'UPLOAD_INVALID');
    return this.attachments.upload(request.auth!, objectApiName, id, file);
  }

  /** Always a download (never shown in the browser), with the detected type. */
  @Get('attachments/:attachmentId/download')
  async download(
    @Param('objectApiName') objectApiName: string,
    @Param('id', IdParamPipe) id: string,
    @Param('attachmentId', IdParamPipe) attachmentId: string,
    @Res({ passthrough: true }) response: HttpResponse,
  ): Promise<StreamableFile> {
    const file = await this.attachments.download(objectApiName, id, attachmentId);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    response.setHeader('Cache-Control', 'private, no-store');
    return new StreamableFile(file.content, {
      type: file.contentType,
      length: file.sizeBytes,
      disposition: contentDisposition(file.fileName),
    });
  }

  @Delete('attachments/:attachmentId')
  @HttpCode(204)
  removeAttachment(
    @Param('objectApiName') objectApiName: string,
    @Param('id', IdParamPipe) id: string,
    @Param('attachmentId', IdParamPipe) attachmentId: string,
  ): Promise<void> {
    return this.attachments.remove(objectApiName, id, attachmentId);
  }
}
