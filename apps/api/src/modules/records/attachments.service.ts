import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import { Injectable, Logger } from '@nestjs/common';
import {
  ATTACHMENT_LIMITS,
  type AttachmentListResponse,
  type AttachmentSummary,
  NOTE_LIST_LIMITS,
} from '@novacrm/shared';
import type { Selectable } from 'kysely';
import { z } from 'zod';
import { AppError } from '../../common/app-error';
import type { AuthContext } from '../../common/http';
import { pageOf, parsePaging } from '../../common/paging';
import type { AttachmentsTable } from '../../database/database';
import { TenantDbService } from '../../database/tenant-db.service';
import { detectContentType } from '../../storage/content-type';
import { StorageService } from '../../storage/storage.service';
import { cleanFileName } from './attachment-file';
import { openForNotes } from './notes-access';
import { type ObjectScope, RecordsService } from './records.service';
import { loadUserRefs } from './user-refs';

/** The uploaded file as the multipart parser gives it (its Content-Type is ignored). */
export interface UploadedContent {
  originalname: string;
  buffer: Buffer;
}

export interface AttachmentDownload {
  fileName: string;
  contentType: string;
  sizeBytes: number;
  content: Readable;
}

export const attachmentTooLarge = () =>
  new AppError(413, 'ATTACHMENT_TOO_LARGE', { max: ATTACHMENT_LIMITS.maxBytes / 1024 / 1024 });

/**
 * Files attached to a record: read access to the record lists and downloads
 * them, edit access adds and deletes them. The database holds the metadata,
 * StorageService the content.
 *
 * A file is never left without its row, nor deleted before the row's delete
 * is committed. Files of soft-deleted records stay (undelete).
 */
@Injectable()
export class AttachmentsService {
  private readonly logger = new Logger(AttachmentsService.name);

  constructor(
    private readonly records: RecordsService,
    private readonly tenantDb: TenantDbService,
    private readonly storage: StorageService,
  ) {}

  async list(
    objectApiName: string,
    id: string,
    query: Record<string, unknown>,
  ): Promise<AttachmentListResponse> {
    const { scope, record } = await openForNotes(this.records, objectApiName, id, 'read');
    const { limit, after } = parsePaging(query, NOTE_LIST_LIMITS, z.uuid());
    const base = scope.trx.selectFrom('attachments').where('record_id', '=', record.id);
    // Ids are UUID v7: newest first.
    let rowsQuery = base.selectAll();
    if (after) rowsQuery = rowsQuery.where('id', '<', after);
    const rows = await rowsQuery
      .orderBy('id', 'desc')
      .limit(limit + 1)
      .execute();
    const count = await base
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .executeTakeFirstOrThrow();
    const { page, nextCursor } = pageOf(rows, limit, (r) => r.id);
    return {
      attachments: await this.summaries(scope, page),
      nextCursor,
      totalCount: Number(count.n),
    };
  }

  /** Checked before the file is received: a caller who may not attach sends nothing for long. */
  async assertCanUpload(auth: AuthContext, objectApiName: string, id: string): Promise<void> {
    await this.tenantDb.runAs(auth, () => openForNotes(this.records, objectApiName, id, 'edit'));
  }

  /**
   * Stores the file, then its row (everything is checked again: the upload
   * may have taken a while). Runs outside a request transaction.
   */
  async upload(
    auth: AuthContext,
    objectApiName: string,
    id: string,
    file: UploadedContent,
  ): Promise<AttachmentSummary> {
    const { buffer } = file;
    if (buffer.length === 0) throw new AppError(400, 'ATTACHMENT_EMPTY');
    if (buffer.length > ATTACHMENT_LIMITS.maxBytes) throw attachmentTooLarge();
    const fileName = cleanFileName(file.originalname);
    const storageKey = `${auth.tenantId}/${randomUUID()}`;

    await this.storage.save(storageKey, buffer);
    try {
      return await this.tenantDb.runAs(auth, async () => {
        const { scope, record } = await openForNotes(this.records, objectApiName, id, 'edit');
        const row = await scope.trx
          .insertInto('attachments')
          .values({
            tenant_id: auth.tenantId,
            record_id: record.id,
            file_name: fileName,
            content_type: detectContentType(buffer, fileName),
            size_bytes: buffer.length,
            storage_key: storageKey,
            created_by: auth.userId,
          })
          .returningAll()
          .executeTakeFirstOrThrow();
        return (await this.summaries(scope, [row]))[0]!;
      });
    } catch (error) {
      await this.storage.delete(storageKey).catch((cleanup: unknown) => {
        this.logger.error(`could not delete the unused file ${storageKey}`, cleanup as Error);
      });
      throw error;
    }
  }

  async download(
    objectApiName: string,
    id: string,
    attachmentId: string,
  ): Promise<AttachmentDownload> {
    const { scope, record } = await openForNotes(this.records, objectApiName, id, 'read');
    const row = await scope.trx
      .selectFrom('attachments')
      .selectAll()
      .where('id', '=', attachmentId)
      .where('record_id', '=', record.id)
      .executeTakeFirst();
    if (!row) throw new AppError(404, 'NOT_FOUND');
    const content = await this.storage.open(row.storage_key);
    if (!content) {
      this.logger.error(`the file of attachment ${row.id} is missing (${row.storage_key})`);
      throw new AppError(404, 'ATTACHMENT_FILE_MISSING');
    }
    return {
      fileName: row.file_name,
      contentType: row.content_type,
      sizeBytes: row.size_bytes,
      content,
    };
  }

  async remove(objectApiName: string, id: string, attachmentId: string): Promise<void> {
    const { scope, record } = await openForNotes(this.records, objectApiName, id, 'edit');
    const row = await scope.trx
      .deleteFrom('attachments')
      .where('id', '=', attachmentId)
      .where('record_id', '=', record.id)
      .returning('storage_key')
      .executeTakeFirst();
    if (!row) throw new AppError(404, 'NOT_FOUND');
    this.tenantDb.afterCommit(() => this.storage.delete(row.storage_key));
  }

  private async summaries(
    scope: ObjectScope,
    rows: Selectable<AttachmentsTable>[],
  ): Promise<AttachmentSummary[]> {
    const userRef = await loadUserRefs(
      scope.trx,
      rows.map((r) => r.created_by),
      scope.locale,
    );
    return rows.map((r) => ({
      id: r.id,
      fileName: r.file_name,
      contentType: r.content_type,
      sizeBytes: r.size_bytes,
      createdBy: userRef(r.created_by),
      createdAt: r.created_at.toISOString(),
    }));
  }
}
