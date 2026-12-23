import { DEFAULT_TIME_ZONE, formatAutoNumber } from '@novacrm/shared';
import { sql, type Transaction } from 'kysely';
import type { Database } from '../../database/database';

type Trx = Transaction<Database>;

/** Records updated per statement when numbering existing records. */
const BATCH_SIZE = 1000;

/** The counter of an auto_number field (a null counter starts at the starting number). */
const nextNumberSql = sql`coalesce(auto_number_next, (config ->> 'starting_number')::bigint, 1)`;

/**
 * Formats auto number `n`; throws on a stored format that is not valid
 * (formats are validated when saved, so this is a programming error).
 */
export function displayAutoNumber(format: string, n: number, date: Date): string {
  const value = formatAutoNumber(format, n, date, DEFAULT_TIME_ZONE);
  if (value === null) throw new Error(`invalid auto number format or number: ${format} / ${n}`);
  return value;
}

/**
 * Takes the next `count` numbers of the object's record name (Auto Number).
 * UPDATE ... RETURNING locks the object row until the transaction ends, so
 * concurrent transactions always get different numbers (they wait for each
 * other). Returns null when the record name is Text.
 *
 * The caller must hold at most FOR KEY SHARE on the object row (not FOR
 * SHARE): two transactions holding SHARE that both UPDATE would deadlock.
 */
export async function allocateRecordNameNumbers(
  trx: Trx,
  objectId: string,
  count: number,
): Promise<{ first: number; format: string } | null> {
  const row = await trx
    .updateTable('object_definitions')
    .set({ auto_number_next: sql`auto_number_next + ${count}::bigint` })
    .where('id', '=', objectId)
    .where('record_name_type', '=', 'auto_number')
    .returning([sql<string>`auto_number_next - ${count}::bigint`.as('first'), 'auto_number_format'])
    .executeTakeFirst();
  if (!row?.auto_number_format) return null;
  return { first: Number(row.first), format: row.auto_number_format };
}

export interface AutoNumberAllocation {
  fieldId: string;
  apiName: string;
  format: string;
  first: number;
}

/**
 * Takes the next `count` numbers of every custom auto_number field of the
 * object (or only of `onlyFieldId`). The field rows are locked in id order first, so two transactions
 * never lock them in a different order (no deadlock).
 */
export async function allocateFieldNumbers(
  trx: Trx,
  objectId: string,
  count: number,
  onlyFieldId?: string,
): Promise<AutoNumberAllocation[]> {
  let query = trx
    .selectFrom('field_definitions')
    .select('id')
    .where('object_id', '=', objectId)
    .where('type', '=', 'auto_number')
    .where('is_name_field', '=', false);
  if (onlyFieldId !== undefined) query = query.where('id', '=', onlyFieldId);
  const fields = await query.orderBy('id').forNoKeyUpdate().execute();
  if (fields.length === 0) return [];

  const rows = await trx
    .updateTable('field_definitions')
    .set({ auto_number_next: sql`${nextNumberSql} + ${count}::bigint` })
    .where(
      'id',
      'in',
      fields.map((f) => f.id),
    )
    .returning([
      'id',
      'api_name',
      sql<string>`config ->> 'display_format'`.as('format'),
      sql<string>`auto_number_next - ${count}::bigint`.as('first'),
    ])
    .execute();
  return rows
    .map((r) => ({ fieldId: r.id, apiName: r.api_name, format: r.format, first: Number(r.first) }))
    .sort((a, b) => (a.fieldId < b.fieldId ? -1 : 1));
}

/**
 * "Generate for existing records" (Salesforce): numbers the object's existing
 * records (deleted ones too, so an undelete keeps a number) in creation
 * order, from the field's current counter, and advances the counter. Date
 * tokens use each record's creation date. Returns how many were numbered.
 *
 * The caller must lock the object row FOR UPDATE (FieldsService does), so no
 * record is created meanwhile.
 */
export async function generateForExistingRecords(
  trx: Trx,
  field: { id: string; objectId: string; apiName: string },
): Promise<number> {
  const records = await trx
    .selectFrom('records')
    .select(['id', 'created_at'])
    .where('object_id', '=', field.objectId)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
  if (records.length === 0) return 0;

  const [allocation] = await allocateFieldNumbers(trx, field.objectId, records.length, field.id);
  if (!allocation) throw new Error(`auto number field ${field.id} not found`);

  for (let start = 0; start < records.length; start += BATCH_SIZE) {
    const values = records.slice(start, start + BATCH_SIZE).map((r, i) => {
      const value = displayAutoNumber(
        allocation.format,
        allocation.first + start + i,
        r.created_at,
      );
      return sql`(${r.id}::uuid, ${value}::text)`;
    });
    await sql`
      update records as r
      set data = r.data || jsonb_build_object(${field.apiName}::text, v.value)
      from (values ${sql.join(values)}) as v (id, value)
      where r.id = v.id
    `.execute(trx);
  }
  return records.length;
}
