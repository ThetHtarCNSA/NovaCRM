import { type DeleteImpact, MASTER_DETAIL_LIMITS } from '@novacrm/shared';
import { sql, type Transaction } from 'kysely';
import type { Database } from '../../database/database';
import { loadRecordFields } from './record-fields';
import { type ChangeContext, writeFieldHistory } from './record-history';

type Trx = Transaction<Database>;

/** A record that one delete request removes. */
export interface DeleteSetRecord {
  id: string;
  objectId: string;
  /** The master-detail field that linked it to its master (null for the deleted record). */
  viaFieldId: string | null;
  /** 0 = the record the user deleted, 1 = its details, 2 = their details. */
  depth: number;
}

/** What deleting a record does to the records around it. */
export interface DeletePlan {
  /** Every record to delete, the requested one first. */
  records: DeleteSetRecord[];
  /** Details deleted with it, by object and master-detail field. */
  cascade: DeleteImpact[];
  /** Live records outside the set whose lookup (on_delete = clear) is cleared. */
  cleared: DeleteImpact[];
  /** Live records outside the set whose lookup (on_delete = restrict) forbids the delete. */
  blocking: DeleteImpact[];
  /** Lookup fields to clear (on_delete = clear) that hold a deleted record's id. */
  clearFields: { fieldId: string; objectId: string; apiName: string }[];
}

/**
 * Deepest record of a cascade: the deleted record is at depth 0 and a chain
 * holds at most MASTER_DETAIL_LIMITS.levels objects (the field API refuses
 * longer chains and cycles), so details are at most at depth levels - 1.
 */
const MAX_CASCADE_DEPTH = MASTER_DETAIL_LIMITS.levels - 1;

/**
 * The record and all of its master-detail details, recursively (detail of a
 * detail), live records only. The recursive CTE is bounded twice: a record
 * already on the path is never visited again (cycle guard) and it stops one
 * level below MAX_CASCADE_DEPTH; finding a record that deep means the
 * metadata is broken, so the delete is refused rather than leaving details
 * behind. Runs in the request's tenant transaction (RLS).
 */
export async function collectDeleteSet(
  trx: Trx,
  objectId: string,
  recordId: string,
): Promise<DeleteSetRecord[]> {
  const result = await sql<{
    id: string;
    object_id: string;
    field_id: string | null;
    depth: number;
  }>`
    with recursive tree (id, object_id, field_id, depth, path) as (
      select r.id, r.object_id, null::uuid, 0, array[r.id]
      from records r
      where r.id = ${recordId} and r.object_id = ${objectId} and not r.is_deleted
      union all
      select c.id, c.object_id, f.id, t.depth + 1, t.path || c.id
      from tree t
      join field_definitions f
        on f.type = 'master_detail' and f.config ->> 'related_object_id' = t.object_id::text
      join records c
        on c.tenant_id = f.tenant_id
       and c.object_id = f.object_id
       and not c.is_deleted
       and c.data @> jsonb_build_object(f.api_name, t.id::text)
      where t.depth <= ${MAX_CASCADE_DEPTH} and c.id <> all (t.path)
    )
    select id, object_id, field_id, depth from tree order by depth, id
  `.execute(trx);

  const seen = new Set<string>();
  const records: DeleteSetRecord[] = [];
  for (const row of result.rows) {
    if (row.depth > MAX_CASCADE_DEPTH) {
      throw new Error(
        `master-detail chain below record ${recordId} is deeper than ${MASTER_DETAIL_LIMITS.levels} levels`,
      );
    }
    // A detail with two masters in the set is reached twice: keep it once.
    if (seen.has(row.id)) continue;
    seen.add(row.id);
    records.push({
      id: row.id,
      objectId: row.object_id,
      viaFieldId: row.field_id,
      depth: Number(row.depth),
    });
  }
  return records;
}

/**
 * Locks the record and its details FOR UPDATE and returns them. Repeats
 * until the set is stable: a detail created (and committed) while the set
 * was being locked is found by the next pass, and once a master is locked no
 * new detail can be saved for it (saving a reference locks the referenced
 * record FOR KEY SHARE). Returns [] when the record does not exist.
 */
export async function lockDeleteSet(
  trx: Trx,
  objectId: string,
  recordId: string,
): Promise<DeleteSetRecord[]> {
  const locked = new Set<string>();
  for (;;) {
    const set = await collectDeleteSet(trx, objectId, recordId);
    const missing = set.map((r) => r.id).filter((id) => !locked.has(id));
    if (missing.length === 0) return set;
    await trx
      .selectFrom('records')
      .select('id')
      .where('id', 'in', missing)
      .orderBy('id')
      .forUpdate()
      .execute();
    for (const id of missing) locked.add(id);
  }
}

/** The cascade, lookups to clear and lookups that forbid the delete of `records`. */
export async function planDelete(trx: Trx, records: DeleteSetRecord[]): Promise<DeletePlan> {
  const ids = records.map((r) => r.id);
  const objectIds = [...new Set(records.map((r) => r.objectId))];

  // Cascade: details by object and master-detail field.
  const cascadeCounts = new Map<string, number>();
  for (const r of records) {
    if (r.viaFieldId) cascadeCounts.set(r.viaFieldId, (cascadeCounts.get(r.viaFieldId) ?? 0) + 1);
  }

  // Live records outside the set that look one of them up.
  const refs = await sql<{ field_id: string; on_delete: string | null; n: number }>`
    select f.id as field_id, f.config ->> 'on_delete' as on_delete, count(*)::int as n
    from field_definitions f
    join records c
      on c.tenant_id = f.tenant_id and c.object_id = f.object_id and not c.is_deleted
    where f.type = 'lookup'
      and f.config ->> 'related_object_id' = any (${objectIds}::text[])
      and c.data ->> f.api_name = any (${ids}::text[])
      and c.id <> all (${ids}::uuid[])
    group by f.id, f.config ->> 'on_delete'
  `.execute(trx);

  const fieldIds = [...cascadeCounts.keys(), ...refs.rows.map((r) => r.field_id)];
  const meta = fieldIds.length
    ? await trx
        .selectFrom('field_definitions as f')
        .innerJoin('object_definitions as o', (join) =>
          join.onRef('o.tenant_id', '=', 'f.tenant_id').onRef('o.id', '=', 'f.object_id'),
        )
        .select([
          'f.id',
          'f.api_name',
          'f.label_ja',
          'f.label_en',
          'o.id as object_id',
          'o.api_name as object_api_name',
          'o.label_ja as object_label_ja',
          'o.label_en as object_label_en',
          'o.plural_ja',
          'o.plural_en',
          'o.is_custom',
          'o.created_at',
        ])
        .where('f.id', 'in', fieldIds)
        .execute()
    : [];
  const byId = new Map(meta.map((m) => [m.id, m] as const));
  const impact = (fieldId: string, count: number): DeleteImpact => {
    const m = byId.get(fieldId)!;
    return {
      objectApiName: m.object_api_name,
      labelJa: m.object_label_ja,
      labelEn: m.object_label_en,
      pluralJa: m.plural_ja,
      pluralEn: m.plural_en,
      fieldApiName: m.api_name,
      fieldLabelJa: m.label_ja,
      fieldLabelEn: m.label_en,
      count,
    };
  };
  // Same order as the related lists: standard objects first, then by creation.
  const order = (a: string, b: string) => {
    const x = byId.get(a)!;
    const y = byId.get(b)!;
    return (
      Number(x.is_custom) - Number(y.is_custom) ||
      x.created_at.getTime() - y.created_at.getTime() ||
      x.object_api_name.localeCompare(y.object_api_name) ||
      x.api_name.localeCompare(y.api_name)
    );
  };

  const cascade = [...cascadeCounts.keys()]
    .sort(order)
    .map((id) => impact(id, cascadeCounts.get(id)!));
  const sortedRefs = [...refs.rows].sort((a, b) => order(a.field_id, b.field_id));
  // A required lookup is always 'restrict' (field API); a missing value means 'clear'.
  const restrict = sortedRefs.filter((r) => r.on_delete === 'restrict');
  const clear = sortedRefs.filter((r) => r.on_delete !== 'restrict');
  return {
    records,
    cascade,
    cleared: clear.map((r) => impact(r.field_id, r.n)),
    blocking: restrict.map((r) => impact(r.field_id, r.n)),
    clearFields: clear.map((r) => {
      const m = byId.get(r.field_id)!;
      return { fieldId: m.id, objectId: m.object_id, apiName: m.api_name };
    }),
  };
}

/**
 * Applies a plan without blocking lookups: clears the lookups, then soft
 * deletes every record of the set with one new delete_batch_id. Returns it.
 * The history of the deleted records stays (for undelete); a cleared lookup is
 * a change of the record that held it.
 */
export async function applyDelete(
  trx: Trx,
  plan: DeletePlan,
  { tenantId, userId }: { tenantId: string; userId: string },
): Promise<string> {
  const ids = plan.records.map((r) => r.id);
  const now = new Date();
  for (const f of plan.clearFields) {
    await writeClearedLookupHistory(trx, { tenantId, userId, now }, f, ids);
    await trx
      .updateTable('records')
      .set({
        data: sql`data - ${f.apiName}::text`,
        updated_by: userId,
        updated_at: now,
      })
      .where('object_id', '=', f.objectId)
      .where('is_deleted', '=', false)
      .where(sql<boolean>`data ->> ${f.apiName} = any (${ids}::text[])`)
      .where('id', 'not in', ids)
      .execute();
  }
  const batch = await sql<{ id: string }>`select uuid_generate_v7() as id`.execute(trx);
  const batchId = batch.rows[0]!.id;
  await trx
    .updateTable('records')
    .set({
      is_deleted: true,
      deleted_at: now,
      deleted_by: userId,
      delete_batch_id: batchId,
      updated_by: userId,
      updated_at: now,
    })
    .where('id', 'in', ids)
    .where('is_deleted', '=', false)
    .execute();
  return batchId;
}

/** History of a lookup that is about to be cleared (tracked field and object only). */
async function writeClearedLookupHistory(
  trx: Trx,
  ctx: ChangeContext,
  lookup: DeletePlan['clearFields'][number],
  deletedIds: string[],
): Promise<void> {
  const object = await trx
    .selectFrom('object_definitions')
    .select('track_field_history')
    .where('id', '=', lookup.objectId)
    .executeTakeFirst();
  if (!object?.track_field_history) return;
  const field = (await loadRecordFields(trx, lookup.objectId, new Map())).find(
    (f) => f.id === lookup.fieldId,
  );
  if (!field?.trackHistory) return;
  // Locked: the value read here is the one the caller clears next.
  const rows = await trx
    .selectFrom('records')
    .select(['id', 'data'])
    .where('object_id', '=', lookup.objectId)
    .where('is_deleted', '=', false)
    .where(sql<boolean>`data ->> ${lookup.apiName} = any (${deletedIds}::text[])`)
    .where('id', 'not in', deletedIds)
    .orderBy('id')
    .forUpdate()
    .execute();
  await writeFieldHistory(
    trx,
    ctx,
    rows.map((r) => ({
      recordId: r.id,
      field,
      before: r.data[lookup.apiName],
      after: null,
    })),
  );
}
