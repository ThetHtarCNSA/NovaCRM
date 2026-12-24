/**
 * One-time cleanup of the development database: removes what Playwright
 * E2E runs left there before they got their own database (objects, fields
 * and records named "E2E…").
 *
 *   npm run dev:cleanup-e2e                 # dry run: only lists what would be deleted
 *   npm run dev:cleanup-e2e -- --delete     # lists, asks to type DELETE, then deletes
 *   npm run dev:cleanup-e2e -- --tenant demo
 *
 * What is deleted (in ONE transaction, all or nothing), in the tenant only:
 * - custom objects whose API name starts with "E2E" (E2E_…, E2EProj_…), with
 *   everything that cascades from them: fields, records, picklist values,
 *   object / field permissions, page layouts and layout items;
 * - fields of other objects whose API name starts with "E2E", or that point
 *   at a deleted object / field (lookup, master-detail, roll-up summary,
 *   formulas reading them); their values are removed from records.data;
 * - records of other objects whose name starts with "E2E" (also soft-deleted
 *   ones); lookup values pointing at them are cleared. Records that are the
 *   master of a remaining detail, or a detail of a master-detail, are skipped
 *   (delete those in the app, so roll-ups are recalculated).
 *
 * Connects as the RLS-restricted app role (DATABASE_APP_URL), so every query
 * sees the chosen tenant only. Refuses with NODE_ENV=production.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { sql, type Transaction } from 'kysely';
import { crossObjectFormulas } from '../modules/metadata/formula-metadata';
import type { FieldRow, ObjectRow } from '../modules/metadata/metadata-rows';
import { removeFieldValues } from '../modules/records/record-store';
import { createDatabase, type Database } from './database';
import { withTenant } from './tenant-context';

type Trx = Transaction<Database>;

const PREFIX = 'E2E';
const RELATIONSHIP_TYPES = ['lookup', 'master_detail'];

interface Plan {
  objects: (ObjectRow & { counts: Record<string, number> })[];
  fields: { object: ObjectRow; field: FieldRow; reason: string; values: number }[];
  records: { object: ObjectRow; id: string; name: string | null; isDeleted: boolean }[];
  /** Lookup values (other records) that point at deleted records: cleared. */
  clearedLookups: { object: ObjectRow; field: FieldRow; count: number }[];
  skippedRecords: { object: ObjectRow; name: string | null; reason: string }[];
}

const startsWithPrefix = (value: string | null) => value !== null && value.startsWith(PREFIX);

async function count(trx: Trx, query: ReturnType<typeof sql<{ n: string }>>): Promise<number> {
  const { rows } = await query.execute(trx);
  return Number(rows[0]?.n ?? 0);
}

/** Everything the cleanup would delete in the current tenant (read only). */
async function buildPlan(trx: Trx): Promise<Plan> {
  const allObjects = await trx.selectFrom('object_definitions').selectAll().execute();
  const allFields = await trx.selectFrom('field_definitions').selectAll().execute();
  const objectById = new Map(allObjects.map((o) => [o.id, o]));

  // 1. Custom objects named E2E… (cascade takes their fields, records, permissions, layouts).
  const e2eObjects = allObjects.filter((o) => o.is_custom && startsWithPrefix(o.api_name));
  const deletedObjectIds = new Set(e2eObjects.map((o) => o.id));
  const objects: Plan['objects'] = [];
  for (const o of e2eObjects) {
    const counts = {
      records: await count(trx, sql`select count(*) as n from records where object_id = ${o.id}`),
      fields: await count(
        trx,
        sql`select count(*) as n from field_definitions where object_id = ${o.id}`,
      ),
      picklistValues: await count(
        trx,
        sql`select count(*) as n from picklist_values p join field_definitions f on f.id = p.field_id where f.object_id = ${o.id}`,
      ),
      objectPermissions: await count(
        trx,
        sql`select count(*) as n from object_permissions where object_id = ${o.id}`,
      ),
      fieldPermissions: await count(
        trx,
        sql`select count(*) as n from field_permissions p join field_definitions f on f.id = p.field_id where f.object_id = ${o.id}`,
      ),
      layoutItems: await count(
        trx,
        sql`select count(*) as n from page_layout_items where object_id = ${o.id}`,
      ),
    };
    objects.push({ ...o, counts });
  }

  // 2. Fields of the remaining objects: named E2E…, or depending on something deleted.
  const remainingFields = allFields.filter((f) => !deletedObjectIds.has(f.object_id));
  const reasons = new Map<string, string>();
  const deletedFieldIds = new Set<string>();
  const deletedFieldNames = (objectId: string) =>
    allFields
      .filter(
        (f) =>
          f.object_id === objectId && (deletedObjectIds.has(objectId) || deletedFieldIds.has(f.id)),
      )
      .map((f) => f.api_name.toLowerCase());
  const mark = (f: FieldRow, reason: string) => {
    if (deletedFieldIds.has(f.id)) return false;
    deletedFieldIds.add(f.id);
    reasons.set(f.id, reason);
    return true;
  };
  for (const f of remainingFields) {
    if (f.is_custom && !f.is_name_field && startsWithPrefix(f.api_name)) {
      mark(f, `API name starts with ${PREFIX}`);
    }
  }
  const cross = await crossObjectFormulas(trx);
  // Repeat until nothing new: a deleted field can make another field depend on something deleted.
  for (let changed = true; changed;) {
    changed = false;
    for (const f of remainingFields) {
      if (deletedFieldIds.has(f.id) || f.is_name_field) continue;
      const config = (f.config ?? {}) as Record<string, unknown>;
      const related = typeof config.related_object_id === 'string' ? config.related_object_id : '';
      if (RELATIONSHIP_TYPES.includes(f.type) && deletedObjectIds.has(related)) {
        changed ||= mark(f, `points at deleted object ${objectById.get(related)?.api_name}`);
      } else if (f.type === 'roll_up_summary') {
        const child = String(config.summarized_object_id ?? '');
        const relationship = String(config.relationship_field_id ?? '');
        const aggregated = String(config.field_to_aggregate ?? '').toLowerCase();
        if (deletedObjectIds.has(child)) {
          changed ||= mark(f, `summarizes deleted object ${objectById.get(child)?.api_name}`);
        } else if (
          deletedFieldIds.has(relationship) ||
          (aggregated !== '' && deletedFieldNames(child).includes(aggregated))
        ) {
          changed ||= mark(f, 'summarizes a deleted field');
        }
      } else if (f.type === 'formula') {
        const c = cross.find((x) => x.field.id === f.id);
        const formula = String(config.formula ?? '');
        const readsDeletedField = deletedFieldNames(f.object_id).some((name) =>
          new RegExp(
            `(^|[^A-Za-z0-9_.])${name.replace(/[$()*+.?[\\\]^{|}]/g, '\\$&')}($|[^A-Za-z0-9_])`,
            'i',
          ).test(formula),
        );
        if (c && [...c.objectIds].some((id) => deletedObjectIds.has(id))) {
          changed ||= mark(f, 'formula reads a deleted object');
        } else if (
          (c && [...c.fieldIds].some((id) => deletedFieldIds.has(id))) ||
          readsDeletedField
        ) {
          changed ||= mark(f, 'formula reads a deleted field');
        }
      }
    }
  }
  const fields: Plan['fields'] = [];
  for (const f of remainingFields.filter((x) => deletedFieldIds.has(x.id))) {
    const values = await count(
      trx,
      sql`select count(*) as n from records where object_id = ${f.object_id} and data ? ${f.api_name}::text`,
    );
    fields.push({
      object: objectById.get(f.object_id)!,
      field: f,
      reason: reasons.get(f.id)!,
      values,
    });
  }

  // 3. Records of the remaining objects named E2E….
  const keptFields = remainingFields.filter((f) => !deletedFieldIds.has(f.id));
  let candidateQuery = trx
    .selectFrom('records')
    .select(['id', 'object_id', 'name', 'is_deleted'])
    .where(sql<boolean>`left(name, ${PREFIX.length}) = ${PREFIX}`);
  if (deletedObjectIds.size > 0) {
    candidateQuery = candidateQuery.where('object_id', 'not in', [...deletedObjectIds]);
  }
  const candidates = await candidateQuery.orderBy('object_id').orderBy('name').execute();
  const records: Plan['records'] = [];
  const skippedRecords: Plan['skippedRecords'] = [];
  const recordIds = new Set<string>();
  for (const r of candidates) {
    const object = objectById.get(r.object_id)!;
    const isDetail = keptFields.some(
      (f) => f.object_id === r.object_id && f.type === 'master_detail',
    );
    if (isDetail) {
      skippedRecords.push({
        object,
        name: r.name,
        reason: 'detail of a master-detail relationship',
      });
      continue;
    }
    records.push({ object, id: r.id, name: r.name, isDeleted: r.is_deleted });
    recordIds.add(r.id);
  }
  // A record that is the master of a remaining (not deleted) detail stays.
  const clearedLookups: Plan['clearedLookups'] = [];
  for (const f of keptFields.filter((x) => RELATIONSHIP_TYPES.includes(x.type))) {
    if (recordIds.size === 0) break;
    const refs = await trx
      .selectFrom('records')
      .select(['id', sql<string>`data ->> ${f.api_name}::text`.as('ref')])
      .where('object_id', '=', f.object_id)
      .where(sql<boolean>`data ->> ${f.api_name}::text = any(${[...recordIds]}::text[])`)
      .execute();
    const fromKept = refs.filter((x) => !recordIds.has(x.id));
    if (fromKept.length === 0) continue;
    if (f.type === 'master_detail') {
      for (const ref of new Set(fromKept.map((x) => x.ref))) {
        const i = records.findIndex((r) => r.id === ref);
        if (i < 0) continue;
        const [r] = records.splice(i, 1);
        recordIds.delete(ref);
        skippedRecords.push({
          object: r!.object,
          name: r!.name,
          reason: 'master of other records',
        });
      }
    } else {
      clearedLookups.push({
        object: objectById.get(f.object_id)!,
        field: f,
        count: fromKept.length,
      });
    }
  }

  return { objects, fields, records, clearedLookups, skippedRecords };
}

function printPlan(tenant: string, plan: Plan): number {
  const total = plan.objects.length + plan.fields.length + plan.records.length;
  console.log(`\nTenant "${tenant}"`);
  console.log(`\nObjects to delete (${plan.objects.length}) — with everything that cascades:`);
  for (const o of plan.objects) {
    const c = o.counts;
    console.log(
      `  - ${o.api_name}  「${o.label_ja}」  records ${c.records}, fields ${c.fields}, ` +
        `picklist values ${c.picklistValues}, object permissions ${c.objectPermissions}, ` +
        `field permissions ${c.fieldPermissions}, layout items ${c.layoutItems}`,
    );
  }
  console.log(`\nFields of other objects to delete (${plan.fields.length}):`);
  for (const f of plan.fields) {
    console.log(
      `  - ${f.object.api_name}.${f.field.api_name}  (${f.field.type}; ${f.reason}; values in ${f.values} records)`,
    );
  }
  console.log(`\nRecords of other objects to delete (${plan.records.length}):`);
  for (const r of plan.records) {
    console.log(
      `  - ${r.object.api_name}: ${r.name}${r.isDeleted ? '  (already in the recycle bin)' : ''}`,
    );
  }
  if (plan.clearedLookups.length > 0) {
    console.log('\nLookup values cleared (they point at deleted records):');
    for (const l of plan.clearedLookups) {
      console.log(`  - ${l.object.api_name}.${l.field.api_name}: ${l.count} records`);
    }
  }
  if (plan.skippedRecords.length > 0) {
    console.log('\nSkipped (delete them in the app):');
    for (const s of plan.skippedRecords) {
      console.log(`  - ${s.object.api_name}: ${s.name} (${s.reason})`);
    }
  }
  return total;
}

async function execute(trx: Trx, plan: Plan): Promise<void> {
  // Fields first (they may point at the objects deleted below), values with them.
  for (const { field } of plan.fields) {
    await trx.deleteFrom('field_definitions').where('id', '=', field.id).execute();
    await removeFieldValues(trx, field.object_id, field.api_name);
  }
  const ids = plan.records.map((r) => r.id);
  if (ids.length > 0) {
    for (const l of plan.clearedLookups) {
      await trx
        .updateTable('records')
        .set({ data: sql`data - ${l.field.api_name}::text` })
        .where('object_id', '=', l.field.object_id)
        .where(sql<boolean>`data ->> ${l.field.api_name}::text = any(${ids}::text[])`)
        .execute();
    }
    await trx.deleteFrom('records').where('id', 'in', ids).execute();
  }
  // Cascades: fields (+ unique indexes via trigger), records, picklist values,
  // object / field permissions, page layouts and layout items.
  const objectIds = plan.objects.map((o) => o.id);
  if (objectIds.length > 0) {
    await trx.deleteFrom('object_definitions').where('id', 'in', objectIds).execute();
  }
}

async function main(): Promise<void> {
  const rootEnv = resolve(__dirname, '../../../../.env');
  if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);
  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      'dev:cleanup-e2e is for the development database; refusing with NODE_ENV=production.',
    );
  }
  const args = process.argv.slice(2);
  const doDelete = args.includes('--delete');
  const tenantIndex = args.indexOf('--tenant');
  const tenantSlug = tenantIndex >= 0 ? args[tenantIndex + 1] : 'demo';
  const appUrl = process.env.DATABASE_APP_URL;
  if (!appUrl) throw new Error('DATABASE_APP_URL is not set (see .env.example).');
  console.log(`Database: ${new URL(appUrl).host}${new URL(appUrl).pathname}`);

  // The tenants table is RLS-protected for the app role: find the id as the owner (read only).
  const ownerUrl = process.env.DATABASE_URL;
  if (!ownerUrl) throw new Error('DATABASE_URL is not set (see .env.example).');
  const owner = createDatabase(ownerUrl, 1);
  const tenant = await owner
    .selectFrom('tenants')
    .select(['id', 'name'])
    .where('slug', '=', tenantSlug!)
    .executeTakeFirst()
    .finally(() => owner.destroy());
  if (!tenant) throw new Error(`Tenant "${tenantSlug}" not found.`);

  const db = createDatabase(appUrl, 1);
  try {
    if (!doDelete) {
      await withTenant(db, tenant.id, async (trx) => {
        const total = printPlan(tenant.name, await buildPlan(trx));
        console.log(
          total === 0
            ? '\nNothing to delete.'
            : '\nDry run: nothing was deleted. Run with --delete to delete the items above.',
        );
      });
      return;
    }

    // Plan and delete in one transaction: what is deleted is exactly what was shown.
    await withTenant(db, tenant.id, async (trx) => {
      await sql`select 1 from object_definitions for update`.execute(trx);
      const plan = await buildPlan(trx);
      const total = printPlan(tenant.name, plan);
      if (total === 0) {
        console.log('\nNothing to delete.');
        return;
      }
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      const answer = await rl.question('\nType DELETE to delete everything listed above: ');
      rl.close();
      if (answer.trim() !== 'DELETE') {
        console.log('Cancelled: nothing was deleted.');
        return;
      }
      await execute(trx, plan);
      console.log(
        `Deleted ${plan.objects.length} objects, ${plan.fields.length} fields and ${plan.records.length} records.`,
      );
    });
  } finally {
    await db.destroy();
  }
}

main().catch((error: unknown) => {
  console.error(
    'Cleanup failed (nothing was deleted):',
    error instanceof Error ? error.message : error,
  );
  process.exitCode = 1;
});
