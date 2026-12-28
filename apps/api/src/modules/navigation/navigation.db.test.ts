/**
 * Main navigation (Milestone 6-A): personal tabs, custom names, the tenant
 * default and the personalization switch. Real Nest app + PostgreSQL.
 * Run with: npm run test:db
 */
import { randomUUID } from 'node:crypto';
import type {
  DefaultNavigation,
  Navigation,
  ObjectDetail,
  UpdateNavigationRequest,
} from '@novacrm/shared';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getEnv } from '../../config/env';
import { createDatabase, type Database } from '../../database/database';
import { withTenant } from '../../database/tenant-context';
import {
  type ApiHarness,
  call,
  createTenantFixture,
  fieldErrors,
  loginToken,
  startApi,
  type TenantFixture,
} from '../../test/api-harness';

const env = getEnv();
const owner: Kysely<Database> = createDatabase(env.DATABASE_URL, 2);
const appDb: Kysely<Database> = createDatabase(env.DATABASE_APP_URL, 2);
const run = randomUUID().slice(0, 8);
const STANDARD = ['Account', 'Contact', 'Lead', 'Opportunity'];

let api: ApiHarness;
let A: TenantFixture;
let B: TenantFixture;
let adminA: string;
let standardA: string;
let adminB: string;

let counter = 0;
async function createObject(body: Record<string, unknown> = {}): Promise<ObjectDetail> {
  const res = await call<ObjectDetail>(api, '/metadata/objects', {
    method: 'POST',
    token: adminA,
    body: {
      apiName: `Nav_${run}_${++counter}`,
      labelJa: 'テスト',
      labelEn: 'Test',
      pluralJa: 'テスト一覧',
      pluralEn: 'Tests',
      deploymentStatus: 'deployed',
      hasTab: true,
      ...body,
    },
  });
  if (res.status !== 201) throw new Error(`create object failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

const removeObject = (o: ObjectDetail) =>
  call(api, `/metadata/objects/${o.apiName}`, { method: 'DELETE', token: adminA });
const setObject = (o: ObjectDetail, body: Record<string, unknown>) =>
  call(api, `/metadata/objects/${o.apiName}`, { method: 'PATCH', token: adminA, body });

async function nav(token: string): Promise<Navigation> {
  const res = await call<Navigation>(api, '/navigation/tabs', { token });
  expect(res.status).toBe(200);
  return res.body;
}
/** Objects only; the pages have their own tests ("pages"). */
const names = (n: Pick<Navigation, 'tabs'>, hidden = false) =>
  n.tabs.filter((t) => t.hidden === hidden && t.itemType === 'object').map((t) => t.apiName);
/** Every item, pages included. */
const allShown = async (token: string) =>
  (await nav(token)).tabs.filter((t) => !t.hidden).map((t) => t.apiName);
const shown = async (token: string) => names(await nav(token));

type SaveTab = UpdateNavigationRequest['tabs'][number];
const visible = (...apiNames: string[]): SaveTab[] =>
  apiNames.map((apiName) => ({ apiName, hidden: false }));
const hidden = (...apiNames: string[]): SaveTab[] =>
  apiNames.map((apiName) => ({ apiName, hidden: true }));

const save = (token: string, tabs: SaveTab[]) =>
  call<Navigation>(api, '/navigation/tabs', { method: 'PUT', token, body: { tabs } });
const reset = (token: string) =>
  call<Navigation>(api, '/navigation/tabs', { method: 'DELETE', token });
const saveDefault = (tabs: SaveTab[], allowPersonalization = true, token = adminA) =>
  call<DefaultNavigation>(api, '/navigation/default', {
    method: 'PUT',
    token,
    body: { tabs, allowPersonalization },
  });

const setRead = (objectId: string, can_read: boolean) =>
  owner
    .updateTable('object_permissions')
    .set({ can_read, can_create: false, can_edit: false, can_delete: false })
    .where('profile_id', '=', A.profileIds.get('standard_user')!)
    .where('object_id', '=', objectId)
    .execute();

beforeAll(async () => {
  A = await createTenantFixture(owner, `nav-${run}-a`);
  B = await createTenantFixture(owner, `nav-${run}-b`);
  api = await startApi();
  adminA = await loginToken(api, A.admin.email);
  standardA = await loginToken(api, A.standard.email);
  adminB = await loginToken(api, B.admin.email);
});

// Every test starts from the standard default, with nobody personalized.
beforeEach(async () => {
  await saveDefault(visible(...STANDARD, '@reports', '@dashboards'));
  await reset(adminA);
  await reset(standardA);
});

afterAll(async () => {
  await api?.app.close();
  await owner.deleteFrom('tenants').where('slug', 'like', `nav-${run}-%`).execute();
  await owner.destroy();
  await appDb.destroy();
});

describe('personal navigation', () => {
  it('order and hidden tabs are saved for this user only', async () => {
    const res = await save(standardA, [
      ...visible('Opportunity', 'Account', 'Contact'),
      ...hidden('Lead'),
    ]);
    expect(res.status).toBe(200);
    for (const n of [res.body, await nav(standardA)]) {
      expect(names(n)).toEqual(['Opportunity', 'Account', 'Contact']);
      expect(names(n, true)).toEqual(['Lead']);
      expect(n.defaultTabs).toEqual([...STANDARD, '@reports', '@dashboards']);
    }
    expect(await shown(adminA)).toEqual(STANDARD);
    expect(await shown(adminB)).toEqual(STANDARD);
    // Hiding a tab changes no permission.
    expect((await call(api, '/records/Lead', { token: standardA })).status).toBe(200);
  });

  it('custom names: per user, per language, blank = the object label', async () => {
    const rename = (customLabel: SaveTab['customLabel']) =>
      save(standardA, [{ apiName: 'Account', hidden: false, customLabel }]);
    const label = async (token: string) =>
      (await nav(token)).tabs.find((t) => t.apiName === 'Account')?.customLabel;

    expect((await rename({ ja: ' 顧客 ', en: '' })).status).toBe(200);
    expect(await label(standardA)).toEqual({ ja: '顧客', en: null });
    expect(await label(adminA)).toBeNull();
    await rename({ ja: ' ', en: '' });
    expect(await label(standardA)).toBeNull();

    const tooLong = await rename({ ja: 'あ'.repeat(81), en: null });
    expect(tooLong.status).toBe(400);
    expect(fieldErrors(tooLong.body)[0]).toMatchObject({
      path: 'tabs.0.customLabel.ja',
      code: 'FIELD_TOO_LONG',
    });
  });

  it('reset goes back to the default and drops custom names', async () => {
    await save(standardA, [
      { apiName: 'Lead', hidden: false, customLabel: { ja: '見込み客', en: null } },
      ...hidden('Account'),
    ]);
    const res = await reset(standardA);
    expect(res.status).toBe(200);
    expect(names(res.body)).toEqual(STANDARD);
    expect(res.body.tabs.every((t) => t.customLabel === null)).toBe(true);
  });

  it('refuses duplicates; ignores objects the user cannot open', async () => {
    const dup = await save(standardA, visible('Lead', 'Lead'));
    expect(dup.status).toBe(400);
    expect(fieldErrors(dup.body)[0]).toMatchObject({
      path: 'tabs.1.apiName',
      code: 'FIELD_DUPLICATE',
    });
    const dev = await createObject({ deploymentStatus: 'in_development' });
    const res = await save(standardA, visible(dev.apiName, 'Missing__c', ...STANDARD));
    expect(res.status).toBe(200);
    expect(names(res.body)).toEqual(STANDARD);
    // Nothing was stored for it: once deployed it comes last, as a new tab.
    await setObject(dev, { deploymentStatus: 'deployed' });
    expect(await shown(standardA)).toEqual([...STANDARD, dev.apiName]);
    await removeObject(dev);
  });

  it('a permission taken away hides the tab; giving it back restores its place and name', async () => {
    const o = await createObject();
    await save(standardA, [
      ...visible('Lead'),
      { apiName: o.apiName, hidden: false, customLabel: { ja: '案件', en: null } },
      ...visible('Account', 'Contact', 'Opportunity'),
    ]);
    await setRead(o.id, false);
    const without = await nav(standardA);
    expect(without.tabs.map((t) => t.apiName)).not.toContain(o.apiName);
    expect(without.defaultTabs).not.toContain(o.apiName);

    // Saving meanwhile keeps the invisible item.
    await save(standardA, [...visible('Account', 'Lead', 'Contact'), ...hidden('Opportunity')]);
    await setRead(o.id, true);
    const back = await nav(standardA);
    expect(names(back)).toEqual(['Account', 'Lead', o.apiName, 'Contact']);
    expect(back.tabs.find((t) => t.apiName === o.apiName)?.customLabel?.ja).toBe('案件');
    await removeObject(o);
  });
});

describe('new and deleted objects', () => {
  it('a new object with a tab goes to the end of the default and of personal navigations', async () => {
    await save(standardA, [...visible('Lead', 'Account'), ...hidden('Contact', 'Opportunity')]);
    const o = await createObject();
    const noTab = await createObject({ hasTab: false });
    expect(await shown(adminA)).toEqual([...STANDARD, o.apiName]);
    expect(await shown(standardA)).toEqual(['Lead', 'Account', o.apiName]);

    // Turning the tab on later appends it too.
    await setObject(noTab, { hasTab: true });
    expect(await shown(adminA)).toEqual([...STANDARD, o.apiName, noTab.apiName]);
    expect(await shown(standardA)).toEqual(['Lead', 'Account', o.apiName, noTab.apiName]);

    // Deleting an object removes its items (cascade).
    await save(standardA, visible(o.apiName, noTab.apiName, 'Lead'));
    expect((await removeObject(o)).status).toBe(204);
    expect((await removeObject(noTab)).status).toBe(204);
    expect(await shown(adminA)).toEqual(STANDARD);
    expect(await shown(standardA)).toEqual(['Lead', 'Account']);
  });
});

describe('an object deleted while a navigation is being saved', () => {
  /** Starts `save` while the delete of the object is not committed yet. */
  async function saveDuringDelete<T>(o: ObjectDetail, save: () => Promise<T>): Promise<T> {
    let saving!: Promise<T>;
    await owner.transaction().execute(async (trx) => {
      await trx.deleteFrom('object_definitions').where('id', '=', o.id).execute();
      saving = save();
      // Long enough for the save to reach the deleted object and wait for us.
      await new Promise((resolve) => setTimeout(resolve, 500));
    });
    return saving;
  }

  it('the save leaves it out instead of failing (personal and default)', async () => {
    const mine = await createObject();
    const tabs = (await nav(standardA)).tabs.map(({ apiName, hidden }) => ({ apiName, hidden }));
    const saved = await saveDuringDelete(mine, () =>
      call<Navigation>(api, '/navigation/tabs', {
        method: 'PUT',
        token: standardA,
        body: { tabs },
      }),
    );
    expect(saved.status).toBe(200);
    expect(names(saved.body)).not.toContain(mine.apiName);

    const shared = await createObject();
    const before = await call<DefaultNavigation>(api, '/navigation/default', { token: adminA });
    const savedDefault = await saveDuringDelete(shared, () =>
      call<DefaultNavigation>(api, '/navigation/default', {
        method: 'PUT',
        token: adminA,
        body: {
          allowPersonalization: true,
          tabs: before.body.tabs.map(({ apiName, hidden }) => ({ apiName, hidden })),
        },
      }),
    );
    expect(savedDefault.status).toBe(200);
    expect(names(savedDefault.body)).not.toContain(shared.apiName);
  });
});

describe('pages: レポート and ダッシュボード', () => {
  const PAGES = ['@reports', '@dashboards'];

  it('are items after the objects of the default, for everybody', async () => {
    const { tabs, defaultTabs } = await nav(standardA);
    expect(await allShown(standardA)).toEqual([...STANDARD, ...PAGES]);
    expect(defaultTabs).toEqual([...STANDARD, ...PAGES]);
    expect(tabs.find((t) => t.apiName === '@reports')).toMatchObject({
      itemType: 'reports',
      pluralJa: 'レポート',
      pluralEn: 'Reports',
    });
    // Every tenant has them.
    expect(await allShown(adminB)).toEqual([...STANDARD, ...PAGES]);
  });

  it('a user moves, renames and removes them; reset brings them back', async () => {
    const res = await save(standardA, [
      { apiName: '@dashboards', hidden: false, customLabel: { ja: '数字', en: null } },
      ...visible('Lead'),
      ...hidden('Account', 'Contact', 'Opportunity', '@reports'),
    ]);
    expect(res.status).toBe(200);
    expect(await allShown(standardA)).toEqual(['@dashboards', 'Lead']);
    expect((await nav(standardA)).tabs[0]).toMatchObject({
      customLabel: { ja: '数字', en: null },
      hidden: false,
    });
    expect((await nav(standardA)).tabs.find((t) => t.apiName === '@reports')?.hidden).toBe(true);
    expect(await allShown(adminA)).toEqual([...STANDARD, ...PAGES]);
    await reset(standardA);
    expect(await allShown(standardA)).toEqual([...STANDARD, ...PAGES]);
  });

  it('an admin changes them in the default; twice in one list is refused', async () => {
    await saveDefault([...visible('@dashboards', ...STANDARD), ...hidden('@reports')]);
    try {
      expect(await allShown(standardA)).toEqual(['@dashboards', ...STANDARD]);
    } finally {
      await saveDefault(visible(...STANDARD, ...PAGES));
    }
    expect((await saveDefault(visible('@reports', '@reports'))).status).toBe(400);
    expect(await allShown(standardA)).toEqual([...STANDARD, ...PAGES]);
  });
});

describe('tenant default', () => {
  it('admins change it; only users who have not personalized follow', async () => {
    await save(adminA, [...visible('Contact', 'Account', 'Lead'), ...hidden('Opportunity')]);
    const res = await saveDefault([
      ...visible('Opportunity', 'Lead', 'Account'),
      ...hidden('Contact'),
    ]);
    expect(res.status).toBe(200);
    expect(names(res.body)).toEqual(['Opportunity', 'Lead', 'Account']);
    expect(names(res.body, true)).toEqual(['Contact']);

    const standard = await nav(standardA);
    expect(names(standard)).toEqual(['Opportunity', 'Lead', 'Account']);
    expect(names(standard, true)).toEqual(['Contact']);
    expect(await shown(adminA)).toEqual(['Contact', 'Account', 'Lead']);
    expect(await shown(adminB)).toEqual(STANDARD);

    // 「デフォルトに戻す」 = the admin's default.
    expect(names((await reset(adminA)).body)).toEqual(['Opportunity', 'Lead', 'Account']);
  });

  it('keeps objects the admin did not send (created meanwhile)', async () => {
    const o = await createObject();
    await saveDefault(visible('Lead', 'Account', 'Contact', 'Opportunity'));
    expect(await shown(standardA)).toEqual([
      'Lead',
      'Account',
      'Contact',
      'Opportunity',
      o.apiName,
    ]);
    await removeObject(o);
  });

  it('switch OFF: default for everyone, no editing; ON again: personal settings are back', async () => {
    await save(standardA, [
      { apiName: 'Lead', hidden: false, customLabel: { ja: '見込み客', en: null } },
      ...visible('Account'),
      ...hidden('Contact', 'Opportunity'),
    ]);
    const before = await nav(standardA);
    expect(before.editable).toBe(true);

    expect((await saveDefault(visible(...STANDARD), false)).body.allowPersonalization).toBe(false);
    const off = await nav(standardA);
    expect(off.editable).toBe(false);
    expect(names(off)).toEqual(STANDARD);
    expect(off.tabs.every((t) => t.customLabel === null)).toBe(true);
    for (const res of [await save(standardA, visible('Lead')), await reset(standardA)]) {
      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({ code: 'NAV_PERSONALIZATION_DISABLED' });
    }

    await saveDefault(visible(...STANDARD), true);
    expect(await nav(standardA)).toEqual(before);
  });

  it('is for admins only', async () => {
    const get = await call(api, '/navigation/default', { token: standardA });
    expect(get.status).toBe(403);
    expect((await saveDefault(visible('Lead'), true, standardA)).status).toBe(403);
    expect((await call(api, '/navigation/tabs')).status).toBe(401);
  });
});

describe('RLS', () => {
  it('a tenant sees and writes only its own navigation rows', async () => {
    await save(standardA, visible(...STANDARD));
    await withTenant(appDb, B.tenantId, async (trx) => {
      expect(await trx.selectFrom('user_navigation_items').selectAll().execute()).toEqual([]);
      const settings = await trx.selectFrom('tenant_settings').select('tenant_id').execute();
      expect(settings).toEqual([{ tenant_id: B.tenantId }]);
      const defaults = await trx.selectFrom('nav_default_items').selectAll().execute();
      expect(defaults).toHaveLength(STANDARD.length + 2);
      expect(defaults.every((r) => r.tenant_id === B.tenantId)).toBe(true);
    });
    for (const table of [
      'tenant_settings',
      'nav_default_items',
      'user_navigation_items',
    ] as const) {
      expect(await appDb.selectFrom(table).selectAll().execute(), table).toEqual([]);
    }
    await expect(
      withTenant(appDb, B.tenantId, (trx) =>
        trx
          .insertInto('tenant_settings')
          .values({ tenant_id: A.tenantId, allow_nav_personalization: false })
          .execute(),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });
});
