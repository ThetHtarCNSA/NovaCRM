import { sql, type Transaction } from 'kysely';
import { AppError } from '../../common/app-error';
import type { Database } from '../../database/database';
import { allocateFieldNumbers, allocateRecordNameNumbers, displayAutoNumber } from './auto-number';
import { writeCreatedHistory } from './record-history';

type Trx = Transaction<Database>;

const UNIQUE_VIOLATION = '23505';
/** Prefix of the per-field unique indexes on records (migration 0008). */
export const RECORD_UNIQUE_INDEX_PREFIX = 'records_uq_';

/** The unique index of a field (same name as records_unique_index_name() in SQL). */
export function recordUniqueIndexName(fieldId: string): string {
  return RECORD_UNIQUE_INDEX_PREFIX + fieldId.replaceAll('-', '');
}

export interface NewRecord {
  /** Record name; ignored (generated) when the object's record name is Auto Number. */
  name?: string;
  ownerId: string;
  /** Field values keyed by field api_name (already validated by the caller). */
  data?: Record<string, unknown>;
}

export interface StoredRecord {
  id: string;
  name: string;
  data: Record<string, unknown>;
}

/**
 * Low-level insert of records of one object, in one statement: generates the
 * record name (Auto Number) and every custom auto_number field, then saves.
 * Permissions, field-level security and validation by field type are the
 * caller's job (RecordsService, Milestone 4-B); seed data and tests use this
 * directly.
 *
 * Locking: the object row is locked FOR KEY SHARE, so field changes (which
 * lock it FOR UPDATE) wait until this transaction ends, while other record
 * inserts do not. The auto number counters are then taken with
 * UPDATE ... RETURNING (see auto-number.ts).
 *
 * When the object has Track Field History on, each record gets its "Created."
 * history row.
 *
 * A value that breaks a Unique / External ID field → 409
 * RECORD_DUPLICATE_VALUE with the field in details.fields.
 */
export async function insertRecords(
  trx: Trx,
  ctx: { tenantId: string; userId: string },
  objectId: string,
  records: NewRecord[],
  now: Date = new Date(),
): Promise<StoredRecord[]> {
  if (records.length === 0) return [];
  const object = await trx
    .selectFrom('object_definitions')
    .select(['id', 'record_name_type', 'track_field_history'])
    .where('id', '=', objectId)
    .forKeyShare()
    .executeTakeFirst();
  if (!object) throw new AppError(404, 'NOT_FOUND');

  const uniqueFields = await trx
    .selectFrom('field_definitions')
    .select(['id', 'api_name', 'label_ja', 'label_en'])
    .where('object_id', '=', objectId)
    .where((eb) => eb.or([eb('unique', '=', true), eb('external_id', '=', true)]))
    .execute();

  const nameNumbers =
    object.record_name_type === 'auto_number'
      ? await allocateRecordNameNumbers(trx, objectId, records.length)
      : null;
  const fieldNumbers = await allocateFieldNumbers(trx, objectId, records.length);

  const rows = records.map((record, i) => {
    const data: Record<string, unknown> = { ...record.data };
    for (const a of fieldNumbers) data[a.apiName] = displayAutoNumber(a.format, a.first + i, now);
    let name = record.name?.trim() ?? '';
    if (nameNumbers) name = displayAutoNumber(nameNumbers.format, nameNumbers.first + i, now);
    if (name === '') {
      throw new AppError(400, 'VALIDATION_FAILED', {}, [
        { path: records.length === 1 ? 'name' : `${i}.name`, code: 'FIELD_REQUIRED' },
      ]);
    }
    return {
      tenant_id: ctx.tenantId,
      object_id: objectId,
      name,
      owner_id: record.ownerId,
      data: JSON.stringify(data),
      created_by: ctx.userId,
      updated_by: ctx.userId,
      created_at: now,
      updated_at: now,
    };
  });

  let saved: StoredRecord[];
  try {
    saved = await trx
      .insertInto('records')
      .values(rows)
      .returning(['id', 'name', 'data'])
      .execute();
  } catch (error) {
    throw duplicateValueError(error, uniqueFields) ?? error;
  }
  if (object.track_field_history) {
    await writeCreatedHistory(
      trx,
      { ...ctx, now },
      saved.map((r) => r.id),
    );
  }
  return saved;
}

/**
 * 409 RECORD_DUPLICATE_VALUE when `error` is a violation of a field's unique
 * index; null for any other error. The transaction is aborted after such an
 * error, so the fields must be known beforehand.
 */
export function duplicateValueError(
  error: unknown,
  fields: { id: string; api_name: string; label_ja: string; label_en: string }[],
): AppError | null {
  const e = error as { code?: unknown; constraint?: unknown } | null;
  if (e?.code !== UNIQUE_VIOLATION || typeof e.constraint !== 'string') return null;
  const field = fields.find((f) => recordUniqueIndexName(f.id) === e.constraint);
  if (!field) return null;
  return new AppError(
    409,
    'RECORD_DUPLICATE_VALUE',
    { field: field.api_name },
    [{ path: `data.${field.api_name}`, code: 'FIELD_DUPLICATE' }],
    { field: field.api_name, labelJa: field.label_ja, labelEn: field.label_en },
  );
}

/**
 * The longest stored value (characters) of a field among the object's
 * records, deleted ones included; 0 when there is none.
 */
export async function longestStoredValue(
  trx: Trx,
  objectId: string,
  apiName: string,
): Promise<number> {
  const row = await trx
    .selectFrom('records')
    .select(sql<number | null>`max(char_length(data ->> ${apiName}::text))`.as('max'))
    .where('object_id', '=', objectId)
    .where(sql<boolean>`data ? ${apiName}::text`)
    .executeTakeFirst();
  return Number(row?.max ?? 0);
}

/** Removes a deleted field's value from every record of the object. */
export async function removeFieldValues(
  trx: Trx,
  objectId: string,
  apiName: string,
): Promise<void> {
  await trx
    .updateTable('records')
    .set({ data: sql`data - ${apiName}::text` })
    .where('object_id', '=', objectId)
    .where(sql<boolean>`data ? ${apiName}::text`)
    .execute();
}
