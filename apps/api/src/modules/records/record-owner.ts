import { MASTER_DETAIL_LIMITS } from '@novacrm/shared';
import { sql, type Transaction } from 'kysely';
import type { Database } from '../../database/database';
import { loadRecordFields } from './record-fields';
import { type ChangeContext, type FieldChange, writeFieldHistory } from './record-history';

type Trx = Transaction<Database>;

/**
 * Owners of master-detail details (Milestone 6-B, like Salesforce): a detail
 * record always has the owner of its master, i.e. the record in the object's
 * first (oldest) master-detail field.
 *
 * Gives the live details of `masterIds`, and their details, the owner their
 * master has now. Call it in the transaction that changed the masters'
 * owner. No permission on the detail objects is needed, and a detail's
 * updated_at / updated_by do not change (like roll-ups); its history gets a
 * row when OwnerId is tracked.
 *
 * Locking: master → detail, each level FOR UPDATE in id order. A detail being
 * created holds its master FOR KEY SHARE, so it is waited for here and found
 * by the next statement; one created later waits for us and reads the new owner.
 */
export async function syncDetailOwners(
  trx: Trx,
  ctx: ChangeContext,
  masterIds: readonly string[],
): Promise<void> {
  let level = [...masterIds];
  for (let depth = 1; depth < MASTER_DETAIL_LIMITS.levels && level.length > 0; depth += 1) {
    level = await syncLevel(trx, ctx, level);
  }
}

/** One level; returns the ids of all the details found (their own details come next). */
async function syncLevel(trx: Trx, ctx: ChangeContext, masterIds: string[]): Promise<string[]> {
  const { rows } = await sql<{
    id: string;
    object_id: string;
    before: string;
    after: string;
  }>`
    with md as (
      select distinct on (f.object_id)
             f.object_id, f.api_name, f.config ->> 'related_object_id' as master_object_id
      from field_definitions f
      where f.type = 'master_detail'
      order by f.object_id, f.created_at, f.id
    )
    select d.id, d.object_id, d.owner_id as before, m.owner_id as after
    from records m
    join md on md.master_object_id = m.object_id::text
    join records d
      on d.object_id = md.object_id
     and not d.is_deleted
     and d.data @> jsonb_build_object(md.api_name, m.id::text)
    where m.id = any (${masterIds}::uuid[])
    order by d.id
    for update of d
  `.execute(trx);
  const changed = rows.filter((r) => r.before !== r.after);
  if (changed.length > 0) {
    await sql`
      update records r
      set owner_id = c.owner_id
      from unnest(${changed.map((r) => r.id)}::uuid[], ${changed.map((r) => r.after)}::uuid[])
        as c (id, owner_id)
      where r.id = c.id
    `.execute(trx);
    await writeOwnerHistory(trx, ctx, changed);
  }
  return rows.map((r) => r.id);
}

async function writeOwnerHistory(
  trx: Trx,
  ctx: ChangeContext,
  changed: { id: string; object_id: string; before: string; after: string }[],
): Promise<void> {
  const tracking = await trx
    .selectFrom('object_definitions')
    .select('id')
    .where('id', 'in', [...new Set(changed.map((r) => r.object_id))])
    .where('track_field_history', '=', true)
    .execute();
  const changes: FieldChange[] = [];
  for (const { id: objectId } of tracking) {
    const fields = await loadRecordFields(trx, objectId, new Map());
    const field = fields.find((f) => f.systemColumn === 'owner_id');
    if (!field) continue;
    for (const { id, object_id, before, after } of changed) {
      if (object_id === objectId) changes.push({ recordId: id, field, before, after });
    }
  }
  await writeFieldHistory(trx, ctx, changes);
}

/**
 * After an object's master-detail field was deleted: when it still has
 * another one, that field is now the first and decides the owners.
 */
export async function syncOwnersOfObject(
  trx: Trx,
  ctx: ChangeContext,
  objectId: string,
): Promise<void> {
  const { rows } = await sql<{ id: string }>`
    select distinct m.id
    from records d
    join (
      select f.api_name from field_definitions f
      where f.object_id = ${objectId} and f.type = 'master_detail'
      order by f.created_at, f.id limit 1
    ) md on true
    join records m on m.id::text = d.data ->> md.api_name and not m.is_deleted
    where d.object_id = ${objectId} and not d.is_deleted
  `.execute(trx);
  // syncDetailOwners also covers the masters' other details (no change there).
  await syncDetailOwners(
    trx,
    ctx,
    rows.map((r) => r.id),
  );
}
