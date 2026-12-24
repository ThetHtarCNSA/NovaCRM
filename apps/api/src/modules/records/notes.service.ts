import { Injectable } from '@nestjs/common';
import {
  type CreateNoteInput,
  NOTE_LIST_LIMITS,
  type NoteListResponse,
  type NoteSummary,
  type UpdateNoteInput,
} from '@novacrm/shared';
import type { Selectable } from 'kysely';
import { z } from 'zod';
import { AppError } from '../../common/app-error';
import { pageOf, parsePaging } from '../../common/paging';
import type { NotesTable } from '../../database/database';
import { openForNotes } from './notes-access';
import { type ObjectScope, RecordsService } from './records.service';
import { loadUserRefs } from './user-refs';

/** Notes of a record: read access to the record lists them, edit access changes them. */
@Injectable()
export class NotesService {
  constructor(private readonly records: RecordsService) {}

  async list(
    objectApiName: string,
    id: string,
    query: Record<string, unknown>,
  ): Promise<NoteListResponse> {
    const { scope, record } = await openForNotes(this.records, objectApiName, id, 'read');
    const { limit, after } = parsePaging(query, NOTE_LIST_LIMITS, z.uuid());
    const base = scope.trx.selectFrom('notes').where('record_id', '=', record.id);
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
      notes: await this.summaries(scope, page),
      nextCursor,
      totalCount: Number(count.n),
    };
  }

  async create(objectApiName: string, id: string, input: CreateNoteInput): Promise<NoteSummary> {
    const { scope, record } = await openForNotes(this.records, objectApiName, id, 'edit');
    const row = await scope.trx
      .insertInto('notes')
      .values({
        tenant_id: scope.auth.tenantId,
        record_id: record.id,
        title: input.title,
        body: input.body,
        created_by: scope.auth.userId,
        updated_by: scope.auth.userId,
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    return (await this.summaries(scope, [row]))[0]!;
  }

  async update(
    objectApiName: string,
    id: string,
    noteId: string,
    input: UpdateNoteInput,
  ): Promise<NoteSummary> {
    const { scope, record } = await openForNotes(this.records, objectApiName, id, 'edit');
    const row = await scope.trx
      .updateTable('notes')
      .set({
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.body !== undefined ? { body: input.body } : {}),
        updated_by: scope.auth.userId,
        updated_at: new Date(),
      })
      .where('id', '=', noteId)
      .where('record_id', '=', record.id)
      .returningAll()
      .executeTakeFirst();
    if (!row) throw new AppError(404, 'NOT_FOUND');
    return (await this.summaries(scope, [row]))[0]!;
  }

  async remove(objectApiName: string, id: string, noteId: string): Promise<void> {
    const { scope, record } = await openForNotes(this.records, objectApiName, id, 'edit');
    const row = await scope.trx
      .deleteFrom('notes')
      .where('id', '=', noteId)
      .where('record_id', '=', record.id)
      .returning('id')
      .executeTakeFirst();
    if (!row) throw new AppError(404, 'NOT_FOUND');
  }

  private async summaries(
    scope: ObjectScope,
    rows: Selectable<NotesTable>[],
  ): Promise<NoteSummary[]> {
    const userRef = await loadUserRefs(
      scope.trx,
      rows.flatMap((r) => [r.created_by, r.updated_by]),
      scope.locale,
    );
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      body: r.body,
      createdBy: userRef(r.created_by),
      createdAt: r.created_at.toISOString(),
      updatedBy: userRef(r.updated_by),
      updatedAt: r.updated_at.toISOString(),
    }));
  }
}
