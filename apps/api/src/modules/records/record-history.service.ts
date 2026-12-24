import { Injectable } from '@nestjs/common';
import {
  formatFieldValue,
  HISTORY_LIMITS,
  HISTORY_WITHOUT_VALUES_TYPES,
  type LocalizedText,
  type RecordFieldValue,
  type RecordHistoryResponse,
} from '@novacrm/shared';
import { sql } from 'kysely';
import { z } from 'zod';
import { AppError } from '../../common/app-error';
import { pageOf, parsePaging } from '../../common/paging';
import { translateAll } from '../../i18n/messages';
import type { RecordField } from './record-fields';
import { RecordsService } from './records.service';
import { loadUserRefs } from './user-refs';

/** `seq` of a history row (a positive bigint). */
const seqKey = z.string().regex(/^[1-9]\d{0,17}$/);

/**
 * Field history of a record, newest first. Same access rules as the record;
 * rows of fields hidden by field-level security are left out (and not
 * counted). 404 while the object's Track Field History is off: the rows stay
 * and are readable again when it is turned on.
 */
@Injectable()
export class RecordHistoryService {
  constructor(private readonly records: RecordsService) {}

  async list(
    objectApiName: string,
    id: string,
    query: Record<string, unknown>,
  ): Promise<RecordHistoryResponse> {
    const locale = typeof query.locale === 'string' ? query.locale : undefined;
    const { scope, record } = await this.records.open(objectApiName, id, 'read', locale);
    if (!scope.object.track_field_history) throw new AppError(404, 'NOT_FOUND');
    const { limit, after } = parsePaging(query, HISTORY_LIMITS, seqKey);

    const fields = new Map(scope.fields.filter((f) => f.visible).map((f) => [f.id, f] as const));
    const base = scope.trx
      .selectFrom('record_history')
      .where('record_id', '=', record.id)
      .where((eb) =>
        eb.or([
          eb('field_id', 'is', null),
          eb(sql<boolean>`field_id = any (${[...fields.keys()]}::uuid[])`, '=', true),
        ]),
      );
    let rowsQuery = base.selectAll();
    if (after) rowsQuery = rowsQuery.where('seq', '<', after);
    const rows = await rowsQuery
      .orderBy('seq', 'desc')
      .limit(limit + 1)
      .execute();
    const count = await base
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .executeTakeFirstOrThrow();
    const { page, nextCursor } = pageOf(rows, limit, (r) => r.seq);

    const readable = new Map<string, boolean>();
    for (const row of page) {
      const target = row.field_id ? fields.get(row.field_id)?.relatedObjectId : null;
      if (target && !readable.has(target)) readable.set(target, await scope.readable(target));
    }
    const value = (
      field: RecordField,
      stored: unknown,
      display: LocalizedText | null,
    ): RecordFieldValue | null => {
      if (stored === null) return null;
      // Names of related records only when the caller may read that object.
      if (field.relatedObjectId && !readable.get(field.relatedObjectId)) {
        return { value: stored, display: null };
      }
      // The same moment in the reader's time zone.
      if (field.type === 'datetime') {
        const options = { locale: scope.locale, timeZone: scope.timeZone };
        return { value: stored, display: formatFieldValue(field, stored, options) };
      }
      return { value: stored, display: display?.[scope.locale] ?? null };
    };

    const userRef = await loadUserRefs(
      scope.trx,
      page.map((r) => r.changed_by),
      scope.locale,
    );
    return {
      entries: page.map((row) => {
        const field = row.field_id ? fields.get(row.field_id)! : null;
        return {
          id: row.id,
          event: row.event,
          at: row.changed_at.toISOString(),
          user: userRef(row.changed_by),
          field: field && {
            apiName: field.apiName,
            labelJa: field.labelJa,
            labelEn: field.labelEn,
            type: field.type,
          },
          valuesRecorded: field !== null && !HISTORY_WITHOUT_VALUES_TYPES.includes(field.type),
          oldValue: field && value(field, row.old_value, row.old_display),
          newValue: field && value(field, row.new_value, row.new_display),
          message: row.event === 'created' ? translateAll('RECORD_HISTORY_CREATED') : null,
        };
      }),
      nextCursor,
      totalCount: Number(count.n),
    };
  }
}
