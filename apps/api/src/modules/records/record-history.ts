import { isDeepStrictEqual } from 'node:util';
import {
  canTrackHistory,
  formatFieldValue,
  HISTORY_WITHOUT_VALUES_TYPES,
  type LocalizedText,
} from '@novacrm/shared';
import type { Transaction } from 'kysely';
import type { Database } from '../../database/database';
import type { RecordField } from './record-fields';
import { loadUserRefs } from './user-refs';

type Trx = Transaction<Database>;

/** Who changes the records, and when (the record's own updated_at). */
export interface ChangeContext {
  tenantId: string;
  userId: string;
  now: Date;
}

/** One changed value: stored form (as in records.data), undefined / null = blank. */
export interface FieldChange {
  recordId: string;
  field: RecordField;
  before: unknown;
  after: unknown;
}

/** The "Created." row of new records. Call only when the object has Track Field History on. */
export async function writeCreatedHistory(
  trx: Trx,
  ctx: ChangeContext,
  recordIds: string[],
): Promise<void> {
  if (recordIds.length === 0) return;
  await trx
    .insertInto('record_history')
    .values(
      recordIds.map((id) => ({
        tenant_id: ctx.tenantId,
        record_id: id,
        event: 'created' as const,
        field_id: null,
        old_value: null,
        new_value: null,
        old_display: null,
        new_display: null,
        changed_by: ctx.userId,
        changed_at: ctx.now,
      })),
    )
    .execute();
}

/**
 * One history row per tracked field whose value really changed. Runs in the
 * transaction of the change. Call only when the object has Track Field
 * History on; fields without "track history" are skipped here.
 *
 * Display values are kept in both languages as they are now, so a picklist
 * label or related record renamed later does not rewrite history.
 * `sameValue` compares stored forms that differ for equal values (ciphertext).
 */
export async function writeFieldHistory(
  trx: Trx,
  ctx: ChangeContext,
  changes: FieldChange[],
  sameValue: (change: FieldChange) => boolean = () => false,
): Promise<void> {
  const changed = changes.filter(
    (c) =>
      c.field.trackHistory &&
      canTrackHistory(c.field.type, c.field.systemColumn) &&
      !isDeepStrictEqual(c.before ?? null, c.after ?? null) &&
      !sameValue(c),
  );
  if (changed.length === 0) return;

  // Names of old and new related records (the old one may be deleted now).
  const relatedIds = new Set<string>();
  for (const c of changed) {
    if (!c.field.relatedObjectId) continue;
    for (const v of [c.before, c.after]) if (typeof v === 'string') relatedIds.add(v);
  }
  const names = new Map<string, string>();
  if (relatedIds.size > 0) {
    const rows = await trx
      .selectFrom('records')
      .select(['id', 'name'])
      .where('id', 'in', [...relatedIds])
      .execute();
    for (const r of rows) names.set(r.id, r.name);
  }

  // Owner changes: the users' names.
  const userIds = changed
    .filter((c) => c.field.systemColumn)
    .flatMap((c) => [c.before, c.after].filter((v): v is string => typeof v === 'string'));
  const userJa = await loadUserRefs(trx, userIds, 'ja');
  const userEn = await loadUserRefs(trx, userIds, 'en');

  const display = (field: RecordField, value: unknown): LocalizedText | null => {
    if (value === null || value === undefined) return null;
    if (field.systemColumn) {
      return { ja: userJa(String(value)).name, en: userEn(String(value)).name };
    }
    if (field.relatedObjectId) {
      const name = names.get(String(value));
      return name === undefined ? null : { ja: name, en: name };
    }
    const ja = formatFieldValue(field, value, { locale: 'ja' });
    const en = formatFieldValue(field, value, { locale: 'en' });
    return ja === null || en === null ? null : { ja, en };
  };
  const json = (value: unknown) =>
    value === null || value === undefined ? null : JSON.stringify(value);

  await trx
    .insertInto('record_history')
    .values(
      // Newest (highest seq) first when read: the first field is inserted last.
      changed.toReversed().map(({ recordId, field, before, after }) => {
        const hidden = HISTORY_WITHOUT_VALUES_TYPES.includes(field.type);
        return {
          tenant_id: ctx.tenantId,
          record_id: recordId,
          event: 'updated' as const,
          field_id: field.id,
          old_value: hidden ? null : json(before),
          new_value: hidden ? null : json(after),
          old_display: hidden ? null : json(display(field, before)),
          new_display: hidden ? null : json(display(field, after)),
          changed_by: ctx.userId,
          changed_at: ctx.now,
        };
      }),
    )
    .execute();
}
