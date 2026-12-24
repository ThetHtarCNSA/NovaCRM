/**
 * Metadata schema (Milestone 3-A): field_definitions, picklist_values,
 * page_layouts, page_layout_items, field_permissions, the new
 * object_definitions columns, name-field protection, RLS, and what
 * provisionTenant() creates. Run with: npm run test:db
 */
import { randomUUID } from 'node:crypto';
import { SYSTEM_FIELDS } from '@novacrm/shared';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getEnv } from '../config/env';
import { STANDARD_OBJECTS, provisionTenant } from '../modules/tenants/provision-tenant';
import { STANDARD_FIELDS } from '../modules/tenants/standard-fields';
import { createTenantFixture, type TenantFixture } from '../test/api-harness';
import { createDatabase, type Database } from './database';
import { withTenant } from './tenant-context';

const env = getEnv();
const owner: Kysely<Database> = createDatabase(env.DATABASE_URL, 2);
/** RLS-restricted app role, as the API uses it. */
const appDb: Kysely<Database> = createDatabase(env.DATABASE_APP_URL, 2);
const run = randomUUID().slice(0, 8);

let A: TenantFixture;
let B: TenantFixture;

beforeAll(async () => {
  A = await createTenantFixture(owner, `meta-${run}-a`);
  B = await createTenantFixture(owner, `meta-${run}-b`);
});

afterAll(async () => {
  await owner.deleteFrom('tenants').where('slug', 'like', `meta-${run}-%`).execute();
  await Promise.all([owner.destroy(), appDb.destroy()]);
});

const objectId = (t: TenantFixture, api: string) => t.objectIds.get(api)!;

function fieldsOf(tenantId: string, objectApi: string) {
  return owner
    .selectFrom('field_definitions as f')
    .innerJoin('object_definitions as o', 'o.id', 'f.object_id')
    .selectAll('f')
    .where('f.tenant_id', '=', tenantId)
    .where('o.api_name', '=', objectApi)
    .orderBy('f.sort_order')
    .execute();
}

async function fieldId(tenantId: string, objectApi: string, fieldApi: string) {
  const f = (await fieldsOf(tenantId, objectApi)).find((x) => x.api_name === fieldApi);
  if (!f) throw new Error(`no field ${objectApi}.${fieldApi}`);
  return f.id;
}

/** A custom object with its own name field and default layout. */
async function createCustomObject(tenantId: string, apiName: string) {
  const object = await owner
    .insertInto('object_definitions')
    .values({
      tenant_id: tenantId,
      api_name: apiName,
      label_ja: 'テスト',
      label_en: 'Test',
      plural_ja: 'テスト',
      plural_en: 'Tests',
      is_custom: true,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  const name = await owner
    .insertInto('field_definitions')
    .values({
      tenant_id: tenantId,
      object_id: object.id,
      api_name: 'Name',
      label_ja: '名前',
      label_en: 'Name',
      type: 'text',
      required: true,
      is_name_field: true,
      length: 80,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  const other = await owner
    .insertInto('field_definitions')
    .values({
      tenant_id: tenantId,
      object_id: object.id,
      api_name: 'Note__c',
      label_ja: 'メモ',
      label_en: 'Note',
      type: 'text',
      is_custom: true,
      length: 100,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  const layout = await owner
    .insertInto('page_layouts')
    .values({
      tenant_id: tenantId,
      object_id: object.id,
      api_name: 'Test_Layout',
      label_ja: 'テストレイアウト',
      label_en: 'Test Layout',
      is_default: true,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await owner
    .insertInto('page_layout_items')
    .values([
      { tenant_id: tenantId, object_id: object.id, layout_id: layout.id, field_id: name.id },
      { tenant_id: tenantId, object_id: object.id, layout_id: layout.id, field_id: other.id },
    ])
    .execute();
  return { objectId: object.id, nameId: name.id, otherId: other.id, layoutId: layout.id };
}

describe('provisionTenant: standard fields', () => {
  it('creates every standard field, with the name field first', async () => {
    for (const o of STANDARD_OBJECTS) {
      const fields = await fieldsOf(A.tenantId, o.api_name);
      expect(fields.map((f) => f.api_name)).toEqual([
        ...STANDARD_FIELDS[o.api_name]!.map((f) => f.api_name),
        ...SYSTEM_FIELDS.map((f) => f.apiName),
      ]);
      const names = fields.filter((f) => f.is_name_field);
      expect(names.map((f) => f.api_name)).toEqual(['Name']);
      expect(names[0]).toMatchObject({ required: true, is_custom: false, type: 'text' });
      expect(fields.every((f) => !f.is_custom)).toBe(true);
    }
  });

  it('includes the extra Account / Lead fields', async () => {
    const account = await fieldsOf(A.tenantId, 'Account');
    expect(account.find((f) => f.api_name === 'NumberOfEmployees')).toMatchObject({
      type: 'number',
      length: 8,
      decimal_places: 0,
    });
    expect(account.find((f) => f.api_name === 'BillingCity')).toMatchObject({ type: 'text' });
    const lead = await fieldsOf(A.tenantId, 'Lead');
    expect(lead.find((f) => f.api_name === 'LeadSource')).toMatchObject({ type: 'picklist' });
  });

  it('Opportunity: StageName and CloseDate are required, StageName is restricted', async () => {
    const opp = await fieldsOf(A.tenantId, 'Opportunity');
    const stage = opp.find((f) => f.api_name === 'StageName')!;
    expect(stage.required).toBe(true);
    expect(stage.config).toMatchObject({ restricted: true });
    expect(opp.find((f) => f.api_name === 'CloseDate')).toMatchObject({
      type: 'date',
      required: true,
    });
    expect(opp.find((f) => f.api_name === 'Amount')).toMatchObject({
      type: 'currency',
      decimal_places: 0,
    });
  });

  it('stores picklist values by api_name with ja/en labels, in order', async () => {
    const values = (fid: string) =>
      owner
        .selectFrom('picklist_values')
        .select(['api_name', 'label_ja', 'is_default'])
        .where('field_id', '=', fid)
        .orderBy('sort_order')
        .execute();

    const stages = await values(await fieldId(A.tenantId, 'Opportunity', 'StageName'));
    expect(stages.map((v) => v.label_ja)).toEqual([
      '見込み',
      '評価',
      '提案',
      '交渉',
      '成約',
      '失注',
    ]);
    expect(stages[0]).toMatchObject({ api_name: 'Prospecting', is_default: true });

    const status = await values(await fieldId(A.tenantId, 'Lead', 'Status'));
    expect(status.map((v) => v.label_ja)).toEqual(['新規', '対応中', '評価済み', '不採用']);

    const source = await values(await fieldId(A.tenantId, 'Lead', 'LeadSource'));
    expect(source.map((v) => v.label_ja)).toEqual(['Web', '展示会', '紹介']);
    expect(source.some((v) => v.is_default)).toBe(false);
  });

  it('Contact.Account and Opportunity.Account look up the tenant’s Account', async () => {
    for (const objectApi of ['Contact', 'Opportunity']) {
      const f = (await fieldsOf(A.tenantId, objectApi)).find((x) => x.api_name === 'Account')!;
      expect(f.type).toBe('lookup');
      expect(f.config).toMatchObject({
        related_object_id: objectId(A, 'Account'),
        on_delete: 'clear',
      });
    }
  });

  it('standard objects are deployed and use the name field labels', async () => {
    const account = await owner
      .selectFrom('object_definitions')
      .selectAll()
      .where('id', '=', objectId(A, 'Account'))
      .executeTakeFirstOrThrow();
    expect(account).toMatchObject({
      deployment_status: 'deployed',
      allow_search: true,
      allow_reports: true,
      has_tab: true,
      record_name_label_ja: '取引先名',
      record_name_label_en: 'Account Name',
      record_name_type: 'text',
    });
  });

  it('creates one default layout per object with every field in order', async () => {
    for (const o of STANDARD_OBJECTS) {
      const layouts = await owner
        .selectFrom('page_layouts')
        .select(['id', 'is_default', 'api_name'])
        .where('object_id', '=', objectId(A, o.api_name))
        .execute();
      expect(layouts).toHaveLength(1);
      expect(layouts[0]).toMatchObject({ is_default: true, api_name: `${o.api_name}_Layout` });
      const items = await owner
        .selectFrom('page_layout_items as i')
        .innerJoin('field_definitions as f', 'f.id', 'i.field_id')
        .select('f.api_name')
        .where('i.layout_id', '=', layouts[0]!.id)
        .orderBy('i.sort_order')
        .execute();
      expect(items.map((i) => i.api_name)).toEqual([
        ...STANDARD_FIELDS[o.api_name]!.map((f) => f.api_name),
        'OwnerId',
      ]);
    }
  });

  it('grants field permissions to every profile', async () => {
    const fields = await fieldsOf(A.tenantId, 'Opportunity');
    const rows = await owner
      .selectFrom('field_permissions')
      .select(['profile_id', 'field_id', 'visible', 'read_only'])
      .where(
        'field_id',
        'in',
        fields.map((f) => f.id),
      )
      .execute();
    expect(rows).toHaveLength(3 * fields.length);
    // Audit system fields (CreatedById, …) are read-only for everyone.
    const audit = new Set(
      fields.filter((f) => f.system_column && f.system_column !== 'owner_id').map((f) => f.id),
    );
    expect(audit.size).toBe(4);
    for (const r of rows.filter((x) => audit.has(x.field_id)))
      expect(r).toMatchObject({ visible: true, read_only: true });
    const flagsOf = (profile: string) =>
      rows
        .filter((r) => r.profile_id === A.profileIds.get(profile) && !audit.has(r.field_id))
        .map((r) => ({ visible: r.visible, read_only: r.read_only }));
    for (const f of flagsOf('system_administrator'))
      expect(f).toEqual({ visible: true, read_only: false });
    for (const f of flagsOf('standard_user'))
      expect(f).toEqual({ visible: true, read_only: false });
    for (const f of flagsOf('read_only')) expect(f).toEqual({ visible: true, read_only: true });
  });

  it('works as the RLS app role and is idempotent (keeps admin changes)', async () => {
    const tenant = await owner
      .insertInto('tenants')
      .values({ name: 'Meta provision', slug: `meta-${run}-prov` })
      .returning('id')
      .executeTakeFirstOrThrow();
    const first = await withTenant(appDb, tenant.id, (trx) => provisionTenant(trx, tenant.id));
    const accountFields = first.fieldIds.get('Account')!;

    // Admin changes: hide Phone from Read Only, remove Website from the layout,
    // change a label.
    await owner
      .updateTable('field_permissions')
      .set({ visible: false, read_only: false })
      .where('profile_id', '=', first.profileIds.get('read_only')!)
      .where('field_id', '=', accountFields.get('Phone')!)
      .execute();
    await owner
      .deleteFrom('page_layout_items')
      .where('field_id', '=', accountFields.get('Website')!)
      .execute();
    await owner
      .updateTable('field_definitions')
      .set({ label_ja: '代表電話' })
      .where('id', '=', accountFields.get('Phone')!)
      .execute();

    const count = async (
      table:
        | 'field_definitions'
        | 'picklist_values'
        | 'page_layouts'
        | 'page_layout_items'
        | 'field_permissions',
    ) =>
      Number(
        (
          await owner
            .selectFrom(table)
            .select((eb) => eb.fn.countAll().as('n'))
            .where('tenant_id', '=', tenant.id)
            .executeTakeFirstOrThrow()
        ).n,
      );
    const before = {
      fields: await count('field_definitions'),
      values: await count('picklist_values'),
      layouts: await count('page_layouts'),
      items: await count('page_layout_items'),
      fls: await count('field_permissions'),
    };

    const second = await withTenant(appDb, tenant.id, (trx) => provisionTenant(trx, tenant.id));
    expect(second.fieldIds).toEqual(first.fieldIds);
    expect({
      fields: await count('field_definitions'),
      values: await count('picklist_values'),
      layouts: await count('page_layouts'),
      items: await count('page_layout_items'),
      fls: await count('field_permissions'),
    }).toEqual(before);

    const phone = await owner
      .selectFrom('field_definitions')
      .select('label_ja')
      .where('id', '=', accountFields.get('Phone')!)
      .executeTakeFirstOrThrow();
    expect(phone.label_ja).toBe('代表電話');
    const fls = await owner
      .selectFrom('field_permissions')
      .select('visible')
      .where('profile_id', '=', first.profileIds.get('read_only')!)
      .where('field_id', '=', accountFields.get('Phone')!)
      .executeTakeFirstOrThrow();
    expect(fls.visible).toBe(false);
  });
});

describe('is_custom CHECK (right(api_name, 3) = __c)', () => {
  const objectValues = (api_name: string, is_custom: boolean) => ({
    tenant_id: A.tenantId,
    api_name,
    label_ja: 'x',
    label_en: 'x',
    plural_ja: 'x',
    plural_en: 'x',
    is_custom,
  });
  const fieldValues = (api_name: string, is_custom: boolean) => ({
    tenant_id: A.tenantId,
    object_id: objectId(A, 'Account'),
    api_name,
    label_ja: 'x',
    label_en: 'x',
    type: 'text' as const,
    is_custom,
  });

  it('"Description" is a standard (not custom) name', async () => {
    await expect(
      owner.insertInto('object_definitions').values(objectValues('Description', true)).execute(),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      owner.insertInto('field_definitions').values(fieldValues('Description', true)).execute(),
    ).rejects.toMatchObject({ code: '23514' });
    await owner.insertInto('field_definitions').values(fieldValues('Description', false)).execute();
    await owner
      .insertInto('object_definitions')
      .values(objectValues('Description', false))
      .execute();
  });

  it('a single underscore is not "__c"', async () => {
    await expect(
      owner.insertInto('field_definitions').values(fieldValues('Desc_c', true)).execute(),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('names ending in __c must be custom', async () => {
    await expect(
      owner.insertInto('field_definitions').values(fieldValues('Region__c', false)).execute(),
    ).rejects.toMatchObject({ code: '23514' });
    await owner.insertInto('field_definitions').values(fieldValues('Region__c', true)).execute();
  });
});

describe('object_definitions settings', () => {
  const base = (api_name: string) => ({
    tenant_id: A.tenantId,
    api_name,
    label_ja: 'x',
    label_en: 'x',
    plural_ja: 'x',
    plural_en: 'x',
    is_custom: true,
  });

  it('new custom objects start in development with Salesforce defaults', async () => {
    const row = await owner
      .insertInto('object_definitions')
      .values(base('Defaults__c'))
      .returningAll()
      .executeTakeFirstOrThrow();
    expect(row).toMatchObject({
      deployment_status: 'in_development',
      record_name_type: 'text',
      allow_reports: false,
      allow_search: false,
      allow_sharing: true,
      allow_bulk_api: true,
      help_type: 'standard',
    });
  });

  it('auto number record names need a {0…} format', async () => {
    for (const auto_number_format of ['A-', null]) {
      await expect(
        owner
          .insertInto('object_definitions')
          .values({ ...base('Auto1__c'), record_name_type: 'auto_number', auto_number_format })
          .execute(),
        String(auto_number_format),
      ).rejects.toMatchObject({ code: '23514' });
    }
    await owner
      .insertInto('object_definitions')
      .values({
        ...base('Auto2__c'),
        record_name_type: 'auto_number',
        auto_number_format: 'A-{0000}',
      })
      .execute();
  });

  it('rejects bad values', async () => {
    for (const bad of [
      { color: 'blue' },
      { deployment_status: 'live' as 'deployed' },
      { help_type: 'url' as const, help_url: null },
    ]) {
      await expect(
        owner
          .insertInto('object_definitions')
          .values({ ...base(`Bad${randomUUID().slice(0, 6)}__c`), ...bad })
          .execute(),
        JSON.stringify(bad),
      ).rejects.toMatchObject({ code: '23514' });
    }
  });
});

describe('name field protection', () => {
  it('cannot be deleted, unflagged, moved or hidden from layouts', async () => {
    const o = await createCustomObject(A.tenantId, 'Protect__c');
    await expect(
      owner.deleteFrom('field_definitions').where('id', '=', o.nameId).execute(),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      owner
        .updateTable('field_definitions')
        .set({ is_name_field: false })
        .where('id', '=', o.nameId)
        .execute(),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      owner
        .updateTable('field_definitions')
        .set({ in_layout: false })
        .where('id', '=', o.nameId)
        .execute(),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      owner
        .updateTable('field_definitions')
        .set({ required: false })
        .where('id', '=', o.nameId)
        .execute(),
    ).rejects.toMatchObject({ code: '23514' });
    // Labels can still change.
    await owner
      .updateTable('field_definitions')
      .set({ label_ja: 'テスト名' })
      .where('id', '=', o.nameId)
      .execute();
  });

  it('cannot be removed from a page layout; other fields can', async () => {
    const o = await createCustomObject(A.tenantId, 'Layout__c');
    await expect(
      owner.deleteFrom('page_layout_items').where('field_id', '=', o.nameId).execute(),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      owner
        .updateTable('page_layout_items')
        .set({ field_id: o.otherId })
        .where('field_id', '=', o.nameId)
        .execute(),
    ).rejects.toMatchObject({ code: '23514' });
    await owner.deleteFrom('page_layout_items').where('field_id', '=', o.otherId).execute();
    // Deleting a normal field is fine too.
    await owner.deleteFrom('field_definitions').where('id', '=', o.otherId).execute();
  });

  it('works for the app role too (RLS context)', async () => {
    const nameId = await fieldId(A.tenantId, 'Account', 'Name');
    await expect(
      withTenant(appDb, A.tenantId, (trx) =>
        trx.deleteFrom('field_definitions').where('id', '=', nameId).execute(),
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });

  it('one name field per object', async () => {
    await expect(
      owner
        .insertInto('field_definitions')
        .values({
          tenant_id: A.tenantId,
          object_id: objectId(A, 'Account'),
          api_name: 'SecondName',
          label_ja: 'x',
          label_en: 'x',
          type: 'text',
          required: true,
          is_name_field: true,
        })
        .execute(),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('deleting the object or the layout still cascades', async () => {
    const o = await createCustomObject(A.tenantId, 'Cascade__c');
    await owner.deleteFrom('page_layouts').where('id', '=', o.layoutId).execute();
    expect(
      await owner
        .selectFrom('page_layout_items')
        .select('id')
        .where('layout_id', '=', o.layoutId)
        .execute(),
    ).toEqual([]);

    const p = await createCustomObject(A.tenantId, 'Cascade2__c');
    await owner.deleteFrom('object_definitions').where('id', '=', p.objectId).execute();
    expect(
      await owner
        .selectFrom('field_definitions')
        .select('id')
        .where('object_id', '=', p.objectId)
        .execute(),
    ).toEqual([]);
  });

  it('deleting a tenant still cascades', async () => {
    const tenant = await owner
      .insertInto('tenants')
      .values({ name: 'Meta delete', slug: `meta-${run}-del` })
      .returning('id')
      .executeTakeFirstOrThrow();
    await withTenant(owner, tenant.id, (trx) => provisionTenant(trx, tenant.id));
    await owner.deleteFrom('tenants').where('id', '=', tenant.id).execute();
    const left = await owner
      .selectFrom('field_definitions')
      .select('id')
      .where('tenant_id', '=', tenant.id)
      .execute();
    expect(left).toEqual([]);
  });
});

describe('unique constraints and foreign keys', () => {
  it('UNIQUE (tenant_id, object_id, api_name) on fields', async () => {
    await expect(
      owner
        .insertInto('field_definitions')
        .values({
          tenant_id: A.tenantId,
          object_id: objectId(A, 'Account'),
          api_name: 'Phone',
          label_ja: 'x',
          label_en: 'x',
          type: 'phone',
        })
        .execute(),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('UNIQUE (field_id, api_name) on picklist values', async () => {
    await expect(
      owner
        .insertInto('picklist_values')
        .values({
          tenant_id: A.tenantId,
          field_id: await fieldId(A.tenantId, 'Lead', 'Status'),
          api_name: 'New',
          label_ja: '新規2',
          label_en: 'New 2',
        })
        .execute(),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('UNIQUE (layout_id, field_id) on layout items', async () => {
    const o = await createCustomObject(A.tenantId, 'Dup__c');
    await expect(
      owner
        .insertInto('page_layout_items')
        .values({
          tenant_id: A.tenantId,
          object_id: o.objectId,
          layout_id: o.layoutId,
          field_id: o.otherId,
        })
        .execute(),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('a layout item’s field must belong to the layout’s object', async () => {
    const o = await createCustomObject(A.tenantId, 'Mismatch__c');
    const phone = await fieldId(A.tenantId, 'Account', 'Phone');
    for (const object_id of [o.objectId, objectId(A, 'Account')]) {
      await expect(
        owner
          .insertInto('page_layout_items')
          .values({ tenant_id: A.tenantId, object_id, layout_id: o.layoutId, field_id: phone })
          .execute(),
      ).rejects.toMatchObject({ code: '23503' });
    }
  });

  it('field permissions must reference a field of the same tenant', async () => {
    await expect(
      owner
        .insertInto('field_permissions')
        .values({
          tenant_id: A.tenantId,
          profile_id: A.profileIds.get('read_only')!,
          field_id: await fieldId(B.tenantId, 'Account', 'Phone'),
        })
        .execute(),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('deleting a field deletes its layout items and permissions', async () => {
    const o = await createCustomObject(A.tenantId, 'Cleanup__c');
    await owner
      .insertInto('field_permissions')
      .values({
        tenant_id: A.tenantId,
        profile_id: A.profileIds.get('read_only')!,
        field_id: o.otherId,
      })
      .execute();
    await owner.deleteFrom('field_definitions').where('id', '=', o.otherId).execute();
    for (const table of ['field_permissions', 'page_layout_items'] as const) {
      expect(
        await owner.selectFrom(table).select('id').where('field_id', '=', o.otherId).execute(),
        table,
      ).toEqual([]);
    }
  });
});

describe('RLS on metadata tables', () => {
  const TABLES = [
    'field_definitions',
    'picklist_values',
    'page_layouts',
    'page_layout_items',
    'field_permissions',
  ] as const;

  it('tenant A sees none of tenant B’s rows (and some of its own)', async () => {
    await withTenant(appDb, A.tenantId, async (trx) => {
      for (const table of TABLES) {
        const rows = await trx.selectFrom(table).select(['tenant_id']).execute();
        expect(rows.length, table).toBeGreaterThan(0);
        expect(
          rows.every((r) => r.tenant_id === A.tenantId),
          table,
        ).toBe(true);
      }
    });
  });

  it('without tenant context nothing is visible', async () => {
    for (const table of TABLES) {
      const rows = await appDb.selectFrom(table).select('id').execute();
      expect(rows, table).toEqual([]);
    }
  });

  it('tenant A cannot write rows for tenant B', async () => {
    await expect(
      withTenant(appDb, A.tenantId, (trx) =>
        trx
          .insertInto('page_layouts')
          .values({
            tenant_id: B.tenantId,
            object_id: objectId(B, 'Account'),
            api_name: 'Hack',
            label_ja: 'x',
            label_en: 'x',
          })
          .execute(),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    // Updating B's fields from A's context touches nothing.
    const updated = await withTenant(appDb, A.tenantId, (trx) =>
      trx
        .updateTable('field_definitions')
        .set({ label_ja: 'hacked' })
        .where('tenant_id', '=', B.tenantId)
        .executeTakeFirst(),
    );
    expect(Number(updated.numUpdatedRows)).toBe(0);
  });
});
