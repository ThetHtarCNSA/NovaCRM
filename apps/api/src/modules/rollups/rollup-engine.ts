import type { RollUpFunction } from '@novacrm/shared';
import { type RawBuilder, sql, type Transaction } from 'kysely';
import type { Database } from '../../database/database';

/**
 * Roll-up summary values (Milestone 5-B). A roll-up's value is stored in the
 * master record's `data` (canonical decimal string, like number fields), so
 * lists can sort and filter on it:
 * - COUNT: number of live details ("0" when none);
 * - SUM: sum of the aggregated field ("0" when none);
 * - MIN / MAX: smallest / largest value (no value when no detail has one).
 *
 * Concurrency (READ COMMITTED): the master object row is locked FOR KEY
 * SHARE before the definitions are read (a definition change locks it FOR
 * UPDATE, so it waits for us and we never write with a stale definition);
 * the master records are locked FOR NO KEY UPDATE (in id order) before a
 * NEW statement aggregates the details, so every detail committed by an
 * earlier writer of the same master is counted, and a later writer waits for
 * our commit and counts ours.
 */

type Trx = Transaction<Database>;
type Data = Record<string, unknown>;

/** A roll-up summary field, resolved for calculation. */
export interface RollUpDefinition {
  fieldId: string;
  /** api_name of the roll-up field (key in the master's data). */
  apiName: string;
  masterObjectId: string;
  detailObjectId: string;
  /** The detail's master-detail field that links it to the master. */
  relationshipFieldId: string;
  relationshipApiName: string;
  fn: RollUpFunction;
  /** api_name of the detail field SUM / MIN / MAX aggregate; null for COUNT. */
  aggregateApiName: string | null;
}

/** A change of one detail record: its data before (null = created) and after (null = deleted). */
export interface DetailChange {
  before: Data | null;
  after: Data | null;
}

/** Masters recalculated per batch by recalculateAllMasters(). */
export const RECALC_BATCH_SIZE = 500;

/**
 * jsonb_build_object takes at most 100 arguments (50 pairs): the values of
 * more roll-ups are merged from several objects.
 */
const PAIRS_PER_OBJECT = 40;

/** Roll-up definitions, by the detail object they summarize or by field id. */
export async function loadRollUps(
  trx: Trx,
  where: { detailObjectId: string } | { fieldIds: readonly string[] },
): Promise<RollUpDefinition[]> {
  if ('fieldIds' in where && where.fieldIds.length === 0) return [];
  let query = trx
    .selectFrom('field_definitions as r')
    .innerJoin('field_definitions as md', (join) =>
      join
        .onRef('md.tenant_id', '=', 'r.tenant_id')
        .on(sql<boolean>`md.id = (r.config ->> 'relationship_field_id')::uuid`),
    )
    .select([
      'r.id',
      'r.api_name',
      'r.object_id',
      'r.config',
      'md.object_id as detail_object_id',
      'md.id as relationship_field_id',
      'md.api_name as relationship_api_name',
    ])
    .where('r.type', '=', 'roll_up_summary')
    .where('md.type', '=', 'master_detail');
  query =
    'detailObjectId' in where
      ? query.where(sql<string>`r.config ->> 'summarized_object_id'`, '=', where.detailObjectId)
      : query.where('r.id', 'in', where.fieldIds);
  const rows = await query.orderBy('r.id').execute();
  return rows.map((r) => ({
    fieldId: r.id,
    apiName: r.api_name,
    masterObjectId: r.object_id,
    detailObjectId: r.detail_object_id,
    relationshipFieldId: r.relationship_field_id,
    relationshipApiName: r.relationship_api_name,
    fn: r.config.function as RollUpFunction,
    aggregateApiName:
      r.config.function === 'COUNT' ? null : (r.config.field_to_aggregate as string),
  }));
}

/** Locks the objects' rows FOR KEY SHARE (in id order). */
async function lockObjects(trx: Trx, objectIds: readonly string[]): Promise<void> {
  if (objectIds.length === 0) return;
  await trx
    .selectFrom('object_definitions')
    .select('id')
    .where('id', 'in', [...new Set(objectIds)])
    .orderBy('id')
    .forKeyShare()
    .execute();
}

/**
 * Updates the roll-ups of the masters affected by detail records that were
 * created, updated (aggregated field or master changed = reparenting: the old
 * and the new master) or deleted. Call it after the detail rows are written,
 * in the same transaction.
 */
export async function recalculateForDetailChanges(
  trx: Trx,
  detailObjectId: string,
  changes: readonly DetailChange[],
): Promise<void> {
  if (changes.length === 0) return;
  const found = await loadRollUps(trx, { detailObjectId });
  if (found.length === 0) return;
  await lockObjects(
    trx,
    found.map((d) => d.masterObjectId),
  );
  // Read again: a definition may have changed while we waited for the lock.
  const definitions = await loadRollUps(trx, { detailObjectId });

  for (const group of groupByRelationship(definitions)) {
    const rel = group[0]!.relationshipApiName;
    const aggregated = group.flatMap((d) => (d.aggregateApiName ? [d.aggregateApiName] : []));
    const masters = new Set<string>();
    const add = (v: unknown) => {
      if (typeof v === 'string' && v !== '') masters.add(v);
    };
    for (const { before, after } of changes) {
      const oldMaster = before?.[rel];
      const newMaster = after?.[rel];
      if (before && after && oldMaster === newMaster) {
        // Same master: only a change of an aggregated value matters.
        if (aggregated.some((f) => !sameValue(before[f], after[f]))) add(newMaster);
      } else {
        add(oldMaster);
        add(newMaster);
      }
    }
    await recalculateMasters(trx, group, [...masters]);
  }
}

/**
 * Locks the masters a detail record points at now (FOR NO KEY UPDATE), before
 * the detail row itself is locked for an update or a delete. Every writer
 * then locks master → detail, like a master delete (the master, then its
 * details): a detail edit and a delete of its master never deadlock.
 */
export async function lockMastersOfDetail(
  trx: Trx,
  detailObjectId: string,
  detailId: string,
): Promise<void> {
  const found = await loadRollUps(trx, { detailObjectId });
  if (found.length === 0) return;
  await lockObjects(
    trx,
    found.map((d) => d.masterObjectId),
  );
  const row = await trx
    .selectFrom('records')
    .select('data')
    .where('id', '=', detailId)
    .where('object_id', '=', detailObjectId)
    .executeTakeFirst();
  if (!row) return;
  const ids = [
    ...new Set(
      found.flatMap((d) => {
        const v = row.data[d.relationshipApiName];
        return typeof v === 'string' && v !== '' ? [v] : [];
      }),
    ),
  ];
  if (ids.length === 0) return;
  await trx
    .selectFrom('records')
    .select('id')
    .where('id', 'in', ids)
    .orderBy('id')
    .forNoKeyUpdate()
    .execute();
}

/**
 * Gives new master records the values of their roll-up fields (COUNT and
 * SUM: 0; a new record has no details yet), in the transaction that creates them.
 */
export async function initializeNewMasters(
  trx: Trx,
  rollUpFieldIds: readonly string[],
  masterIds: readonly string[],
): Promise<void> {
  if (rollUpFieldIds.length === 0 || masterIds.length === 0) return;
  const definitions = await loadRollUps(trx, { fieldIds: rollUpFieldIds });
  for (const group of groupByRelationship(definitions)) {
    await recalculateMasters(trx, group, masterIds);
  }
}

/**
 * One batch of a full recalculation of a roll-up field: the next
 * RECALC_BATCH_SIZE live masters after `afterId` (in id order). The caller
 * runs each batch in its own transaction, so a large object never holds its
 * locks for long. Returns the last master id of the batch (null when none
 * was left), or null when the roll-up field no longer exists.
 */
export async function recalculateMasterBatch(
  trx: Trx,
  fieldId: string,
  afterId: string | null,
): Promise<{ lastId: string | null; count: number } | null> {
  const found = await loadRollUps(trx, { fieldIds: [fieldId] });
  if (found.length === 0) return null;
  await lockObjects(trx, [found[0]!.masterObjectId]);
  const [definition] = await loadRollUps(trx, { fieldIds: [fieldId] });
  if (!definition) return null;

  let query = trx
    .selectFrom('records')
    .select('id')
    .where('object_id', '=', definition.masterObjectId)
    .where('is_deleted', '=', false);
  if (afterId) query = query.where('id', '>', afterId);
  const rows = await query.orderBy('id').limit(RECALC_BATCH_SIZE).execute();
  if (rows.length === 0) return { lastId: null, count: 0 };
  await recalculateMasters(
    trx,
    [definition],
    rows.map((r) => r.id),
  );
  return { lastId: rows.at(-1)!.id, count: rows.length };
}

/**
 * Recalculates `definitions` (one master object, one detail object, one
 * relationship field) for the given master records. Deleted / unknown
 * masters are skipped. Rows whose values do not change are not written.
 */
export async function recalculateMasters(
  trx: Trx,
  definitions: readonly RollUpDefinition[],
  masterIds: readonly string[],
): Promise<void> {
  if (definitions.length === 0 || masterIds.length === 0) return;
  const first = definitions[0]!;
  const locked = await trx
    .selectFrom('records')
    .select('id')
    .where('id', 'in', [...new Set(masterIds)])
    .where('object_id', '=', first.masterObjectId)
    .where('is_deleted', '=', false)
    .orderBy('id')
    .forNoKeyUpdate()
    .execute();
  if (locked.length === 0) return;

  const keys = definitions.map((d) => d.apiName);
  const values: RawBuilder<unknown>[] = [];
  for (let i = 0; i < definitions.length; i += PAIRS_PER_OBJECT) {
    const pairs = definitions
      .slice(i, i + PAIRS_PER_OBJECT)
      .map((d) => sql`${d.apiName}::text, ${aggregateExpr(d)}`);
    values.push(sql`jsonb_build_object(${sql.join(pairs)})`);
  }
  const computed = sql`jsonb_strip_nulls(${sql.join(values, sql` || `)})`;
  const ids = locked.map((r) => r.id);

  // A new statement: its snapshot sees every detail committed before the locks.
  await sql`
    update records r
    set data = (r.data - ${keys}::text[]) || a.vals
    from (
      select m.id, ${computed} as vals
      from unnest(${ids}::uuid[]) as m (id)
      left join records d
        on d.object_id = ${first.detailObjectId}
       and not d.is_deleted
       and d.data @> jsonb_build_object(${first.relationshipApiName}::text, m.id::text)
      group by m.id
    ) a
    where r.id = a.id
      and r.data is distinct from (r.data - ${keys}::text[]) || a.vals
  `.execute(trx);
}

/** The aggregate of one roll-up as text (canonical decimal), null = no value. */
function aggregateExpr(d: RollUpDefinition): RawBuilder<unknown> {
  if (d.fn === 'COUNT' || !d.aggregateApiName) return sql`count(d.id)::text`;
  const value = sql`(d.data ->> ${d.aggregateApiName})::numeric`;
  switch (d.fn) {
    case 'SUM':
      return sql`trim_scale(coalesce(sum(${value}), 0))::text`;
    case 'MIN':
      return sql`trim_scale(min(${value}))::text`;
    case 'MAX':
      return sql`trim_scale(max(${value}))::text`;
  }
}

/** Definitions grouped by (master object, relationship field). */
function groupByRelationship(definitions: readonly RollUpDefinition[]): RollUpDefinition[][] {
  const groups = new Map<string, RollUpDefinition[]>();
  for (const d of definitions) {
    const key = `${d.masterObjectId}:${d.relationshipFieldId}`;
    groups.set(key, [...(groups.get(key) ?? []), d]);
  }
  return [...groups.values()];
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}
