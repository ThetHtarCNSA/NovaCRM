/**
 * Global search and recently viewed records (Milestone 6-C): real Nest app +
 * PostgreSQL. Run with: npm run test:db
 */
import { randomUUID } from 'node:crypto';
import {
  normalizeSearchText,
  type ObjectDetail,
  type RecentRecordsResponse,
  type RecordDetail,
  type RecordListResponse,
  SEARCH_LIMITS,
  type SearchResponse,
  type SearchSuggestResponse,
} from '@novacrm/shared';
import { type Kysely, sql, type Transaction } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
const owner: Kysely<Database> = createDatabase(env.DATABASE_URL, 3);
const appDb: Kysely<Database> = createDatabase(env.DATABASE_APP_URL, 2);
const run = randomUUID().slice(0, 8);

let api: ApiHarness;
let A: TenantFixture;
let B: TenantFixture;
let adminA: string;
let standardA: string;
let adminB: string;

let counter = 0;
/** A deployed custom object of tenant A; readable by the standard user. */
async function createObject(body: Record<string, unknown> = {}): Promise<ObjectDetail> {
  const res = await call<ObjectDetail>(api, '/metadata/objects', {
    method: 'POST',
    token: adminA,
    body: {
      apiName: `Srch_${run}_${++counter}`,
      labelJa: 'テスト',
      labelEn: 'Test',
      pluralJa: 'テスト一覧',
      pluralEn: 'Tests',
      deploymentStatus: 'deployed',
      allowSearch: true,
      ...body,
    },
  });
  if (res.status !== 201) throw new Error(`create object failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

async function addField(object: ObjectDetail, body: Record<string, unknown>): Promise<string> {
  const res = await call<{ id: string }>(api, `/metadata/objects/${object.apiName}/fields`, {
    method: 'POST',
    token: adminA,
    body: { labelJa: '項目', labelEn: 'Field', ...body },
  });
  if (res.status !== 201) throw new Error(`create field failed: ${JSON.stringify(res.body)}`);
  return res.body.id;
}

/** Hides a field from the standard user. */
const hide = async (fieldId: string) => {
  await owner
    .insertInto('field_permissions')
    .values({
      tenant_id: A.tenantId,
      field_id: fieldId,
      profile_id: A.profileIds.get('standard_user')!,
      visible: false,
      read_only: false,
    })
    .onConflict((oc) =>
      oc
        .columns(['tenant_id', 'profile_id', 'field_id'])
        .doUpdateSet({ visible: false, read_only: false }),
    )
    .execute();
};

async function create(
  object: string,
  data: Record<string, unknown>,
  token = adminA,
): Promise<string> {
  const res = await call<RecordDetail>(api, `/records/${object}`, {
    method: 'POST',
    token,
    body: { data },
  });
  if (res.status !== 201) throw new Error(`create record failed: ${JSON.stringify(res.body)}`);
  return res.body.id;
}

/** Rows straight into the table; the last one is the newest. */
async function bulk(objectId: string, rows: { name: string; data?: object }[]): Promise<void> {
  const start = Date.now() - rows.length * 1000;
  await owner
    .insertInto('records')
    .values(
      rows.map((r, i) => ({
        tenant_id: A.tenantId,
        object_id: objectId,
        name: r.name,
        owner_id: A.admin.id,
        created_by: A.admin.id,
        updated_by: A.admin.id,
        updated_at: new Date(start + i * 1000),
        data: JSON.stringify(r.data ?? {}),
      })),
    )
    .execute();
}

const search = (q: string, token = adminA, extra = '') =>
  call<SearchResponse>(api, `/search?locale=ja&q=${encodeURIComponent(q)}${extra}`, { token });
const suggest = (q: string, token = adminA) =>
  call<SearchSuggestResponse>(api, `/search/suggest?locale=ja&q=${encodeURIComponent(q)}`, {
    token,
  });

/** Names found in one object. */
async function found(object: string, q: string, token = adminA): Promise<string[]> {
  const res = await search(q, token);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return (
    res.body.sections.find((s) => s.object.apiName === object)?.hits.map((h) => h.record.name) ?? []
  );
}

beforeAll(async () => {
  A = await createTenantFixture(owner, `search-${run}-a`);
  B = await createTenantFixture(owner, `search-${run}-b`);
  api = await startApi();
  adminA = await loginToken(api, A.admin.email);
  standardA = await loginToken(api, A.standard.email);
  adminB = await loginToken(api, B.admin.email);
});

afterAll(async () => {
  await api?.app.close();
  await owner.deleteFrom('tenants').where('slug', 'like', `search-${run}-%`).execute();
  await owner.destroy();
  await appDb.destroy();
});

describe('search_normalize()', () => {
  it('gives the same result as normalizeSearchText()', async () => {
    const kana = Array.from({ length: 0x30ff - 0x3040 }, (_, i) =>
      String.fromCodePoint(0x3041 + i),
    ).join('');
    const halfWidth = Array.from({ length: 0xffef - 0xff00 }, (_, i) =>
      String.fromCodePoint(0xff01 + i),
    ).join('');
    const latin = Array.from({ length: 0x24f - 0x20 }, (_, i) =>
      String.fromCodePoint(0x20 + i),
    ).join('');
    const texts = [
      kana,
      halfWidth,
      latin,
      'ｶﾞｷﾞﾊﾟ',
      '㈱㍿①Ⅳ',
      'ΟΔΟΣ',
      'İstanbul',
      '𠮷野家😀',
      '髙﨑',
      '',
    ];
    for (const text of texts) {
      const { rows } = await sql<{ n: string }>`select search_normalize(${text}) as n`.execute(
        appDb,
      );
      expect(rows[0]!.n).toBe(normalizeSearchText(text));
    }
  });
});

describe('Japanese text', () => {
  let object: string;
  beforeAll(async () => {
    const o = await createObject();
    object = o.apiName;
    await addField(o, { apiName: 'Memo', type: 'text', settings: { length: 100 } });
    for (const Name of ['株式会社さくら商事', 'サクラ工業', 'ＡＢＣ商会', 'abc ﾄﾚｰﾄﾞ ０３', '林']) {
      await create(object, { Name });
    }
  });

  it.each([
    ['さくら', ['株式会社さくら商事', 'サクラ工業']],
    ['サクラ', ['株式会社さくら商事', 'サクラ工業']],
    ['ｻｸﾗ', ['株式会社さくら商事', 'サクラ工業']],
    ['abc', ['ＡＢＣ商会', 'abc ﾄﾚｰﾄﾞ ０３']],
    ['ＡＢＣ', ['ＡＢＣ商会', 'abc ﾄﾚｰﾄﾞ ０３']],
    ['トレード', ['abc ﾄﾚｰﾄﾞ ０３']],
    ['とれーど', ['abc ﾄﾚｰﾄﾞ ０３']],
    ['03', ['abc ﾄﾚｰﾄﾞ ０３']],
    // Two characters and one character: no trigram.
    ['商事', ['株式会社さくら商事']],
    ['林', ['林']],
    // Every word must match, in any order; 全角 space too.
    ['商事　さくら', ['株式会社さくら商事']],
    ['さくら 林', []],
    // LIKE wildcards are plain text.
    ['%%%', []],
    ['さ_ら', []],
    ['a%c', []],
  ])('「%s」', async (q, expected) => {
    expect((await found(object, q)).sort()).toEqual([...expected].sort());
  });

  it('「さくら」 finds 「サクラ商事」', async () => {
    const o = await createObject();
    await create(o.apiName, { Name: 'サクラ商事' });
    expect(await found(o.apiName, 'さくら')).toEqual(['サクラ商事']);
    expect(await found(o.apiName, 'さくら商事')).toEqual(['サクラ商事']);
  });

  it('the list view search normalizes the same way', async () => {
    const list = async (q: string) =>
      (
        await call<RecordListResponse>(api, `/records/${object}?q=${encodeURIComponent(q)}`, {
          token: adminA,
        })
      ).body.records
        .map((r) => r.name)
        .sort();
    expect(await list('さくら')).toEqual(['サクラ工業', '株式会社さくら商事'].sort());
    expect(await list('ｻｸﾗ')).toEqual(['サクラ工業', '株式会社さくら商事'].sort());
    expect(await list('ＡＢＣ')).toEqual(['ＡＢＣ商会', 'abc ﾄﾚｰﾄﾞ ０３'].sort());
    expect(await list('%')).toEqual([]);
    expect(await list('％')).toEqual([]);
  });
});

describe('fields and order', () => {
  it('searches text, text area, phone, email, url, auto number and picklist labels', async () => {
    const o = await createObject();
    const text = (apiName: string, type: string, settings?: object) =>
      addField(o, { apiName, type, ...(settings ? { settings } : {}) });
    await text('Txt', 'text', { length: 100 });
    await text('Area', 'text_area');
    await text('Tel', 'phone');
    await text('Mail', 'email');
    await text('Site', 'url');
    await text('Long', 'long_text_area', { length: 1000 });
    await text('Secret', 'encrypted_text', { length: 50 });
    const picklistValues = [
      { apiName: 'Hot', labelJa: '有望案件', labelEn: 'Promising' },
      { apiName: 'Cold', labelJa: '見込薄', labelEn: 'Unlikely' },
    ];
    await addField(o, { apiName: 'Pick', type: 'picklist', picklistValues });
    await addField(o, { apiName: 'Multi', type: 'multi_picklist', picklistValues });
    await create(o.apiName, {
      Name: 'R1',
      Txt__c: 'テキスト値',
      Area__c: '一行目\n二行目の文',
      Tel__c: '03-9876-5432',
      Mail__c: 'Info@Example.JP',
      Site__c: 'https://nova.example.jp/path',
      Long__c: 'ロングテキスト',
      Secret__c: 'ひみつのことば',
      Pick__c: 'Hot',
      Multi__c: ['Cold'],
    });
    for (const q of ['てきすと値', '二行目', '9876', 'info@example', 'nova.example', '有望案件']) {
      expect(await found(o.apiName, q), q).toEqual(['R1']);
    }
    expect(await found(o.apiName, 'promis')).toEqual(['R1']);
    expect(await found(o.apiName, '見込薄')).toEqual(['R1']);
    // Words in different fields.
    expect(await found(o.apiName, '有望 9876 r1')).toEqual(['R1']);
    // Long text and encrypted text are not searched; api_names of picklist values neither.
    for (const q of ['ロング', 'ひみつの', 'Cold']) {
      expect(await found(o.apiName, q), q).toEqual([]);
    }

    const [section] = (await search('9876')).body.sections;
    expect(section!.hits[0]!.match).toMatchObject({
      fieldApiName: 'Tel__c',
      display: '03-9876-5432',
    });
    const [byName] = (await search('R1', adminA, `&object=${o.apiName}`)).body.sections;
    expect(byName!.hits[0]!.match).toBeNull();
  });

  it('follows updates, renamed picklist labels, deleted fields and deleted records', async () => {
    const o = await createObject();
    await addField(o, { apiName: 'Txt', type: 'text', settings: { length: 100 } });
    const id = await create(o.apiName, { Name: '変更前レコード', Txt__c: 'けされる値' });
    await call(api, `/records/${o.apiName}/${id}`, {
      method: 'PATCH',
      token: adminA,
      body: { data: { Name: '変更後レコード' } },
    });
    expect(await found(o.apiName, '変更前')).toEqual([]);
    expect(await found(o.apiName, '変更後')).toEqual(['変更後レコード']);
    expect(await found(o.apiName, 'けされる')).toEqual(['変更後レコード']);

    const del = await call(api, `/metadata/objects/${o.apiName}/fields/Txt__c`, {
      method: 'DELETE',
      token: adminA,
    });
    expect(del.status).toBeLessThan(300);
    expect(await found(o.apiName, 'けされる')).toEqual([]);
    const { rows } = await sql<{ body: string }>`
      select body from record_search where record_id = ${id}
    `.execute(owner);
    expect(rows[0]!.body).not.toContain('けされる');

    await call(api, `/records/${o.apiName}/${id}`, { method: 'DELETE', token: adminA });
    expect(await found(o.apiName, '変更後')).toEqual([]);
  });

  it('exact name, name prefix, name, other fields; pages do not repeat or skip', async () => {
    const o = await createObject();
    await addField(o, { apiName: 'Txt', type: 'text', settings: { length: 100 } });
    await bulk(o.id, [
      { name: 'あおぞら' },
      { name: 'あおぞら銀行' },
      { name: '株式会社あおぞら' },
      { name: 'その他', data: { Txt__c: 'あおぞら' } },
      // Same updated_at for many rows: ties are broken by id.
      ...Array.from({ length: 25 }, (_, i) => ({ name: `社団あおぞら${i}` })),
    ]);
    await sql`update records set updated_at = now() where object_id = ${o.id} and name like '社団%'`.execute(
      owner,
    );
    const names: string[] = [];
    let cursor = '';
    for (let page = 0; page < 5; page++) {
      const res = await search('アオゾラ', adminA, `&object=${o.apiName}${cursor}`);
      const section = res.body.sections[0]!;
      names.push(...section.hits.map((h) => h.record.name));
      if (!section.nextCursor) break;
      expect(section.hits).toHaveLength(SEARCH_LIMITS.pageSize);
      cursor = `&cursor=${section.nextCursor}`;
    }
    expect(names).toHaveLength(29);
    expect(new Set(names).size).toBe(29);
    expect(names.slice(0, 2)).toEqual(['あおぞら', 'あおぞら銀行']);
    expect(names.slice(-2)).toEqual(['株式会社あおぞら', 'その他']);
  });

  it('the dropdown has at most 8 records in all, grouped by object', async () => {
    const [one, two] = [await createObject(), await createObject()];
    const word = `どろっぷ${run}`;
    await bulk(
      one.id,
      Array.from({ length: 10 }, (_, i) => ({ name: `その${word}${i}` })),
    );
    await bulk(two.id, [{ name: word }]);
    const { groups } = (await suggest(word)).body;
    // The exact name first.
    expect(groups.map((g) => g.object.apiName)).toEqual([two.apiName, one.apiName]);
    expect(groups.map((g) => g.hits.length)).toEqual([1, 7]);
  });

  it('blank, too long and invalid queries', async () => {
    expect((await search('　 ')).body.sections).toEqual([]);
    expect((await suggest('')).body.groups).toEqual([]);
    expect(fieldErrors((await search('あ'.repeat(101))).body)[0]).toMatchObject({
      path: 'q',
      code: 'FIELD_TOO_LONG',
    });
    for (const cursor of ['xx', Buffer.from('{"rank":9}').toString('base64url')]) {
      const res = await search('あお', adminA, `&object=Account&cursor=${cursor}`);
      expect(fieldErrors(res.body)[0]?.code).toBe('FIELD_INVALID_CURSOR');
    }
    expect((await search('あお', adminA, '&object=Nothing')).status).toBe(404);
    expect((await call(api, '/search?q=a')).status).toBe(401);
  });
});

describe('access', () => {
  it('only objects with Allow Search that the user can read', async () => {
    const word = `あくせす${run}`;
    const open = await createObject();
    const off = await createObject({ allowSearch: false });
    const dev = await createObject({ deploymentStatus: 'in_development' });
    const noRead = await createObject();
    for (const o of [open, off, dev, noRead]) await create(o.apiName, { Name: word });
    await owner
      .updateTable('object_permissions')
      .set({ can_read: false, can_create: false, can_edit: false, can_delete: false })
      .where('profile_id', '=', A.profileIds.get('standard_user')!)
      .where('object_id', '=', noRead.id)
      .execute();

    const objects = async (token: string) =>
      (await search(word, token)).body.sections.map((s) => s.object.apiName);
    expect(await objects(adminA)).toEqual([open, dev, noRead].map((o) => o.apiName));
    expect(await objects(standardA)).toEqual([open.apiName]);
    expect((await suggest(word, standardA)).body.groups.map((g) => g.object.apiName)).toEqual([
      open.apiName,
    ]);
    for (const o of [off, dev, noRead]) {
      expect((await search(word, standardA, `&object=${o.apiName}`)).status).toBe(404);
    }

    // Turned on later: found at once, without touching the records.
    await call(api, `/metadata/objects/${off.apiName}`, {
      method: 'PATCH',
      token: adminA,
      body: { allowSearch: true },
    });
    expect(await objects(standardA)).toEqual([open.apiName, off.apiName]);
  });

  it('details need read permission on their master', async () => {
    const word = `めいさい${run}`;
    const master = await createObject();
    const detail = await createObject();
    await addField(detail, {
      apiName: 'Master',
      type: 'master_detail',
      settings: { related_object_id: master.id },
    });
    const masterId = await create(master.apiName, { Name: 'M' });
    await create(detail.apiName, { Name: word, Master__c: masterId });
    expect(await found(detail.apiName, word, standardA)).toEqual([word]);
    await owner
      .updateTable('object_permissions')
      .set({ can_read: false, can_create: false, can_edit: false, can_delete: false })
      .where('profile_id', '=', A.profileIds.get('standard_user')!)
      .where('object_id', '=', master.id)
      .execute();
    expect(await found(detail.apiName, word, standardA)).toEqual([]);
  });

  it('a match in a hidden field does not show the record', async () => {
    const o = await createObject();
    await hide(await addField(o, { apiName: 'Hid', type: 'text', settings: { length: 100 } }));
    await hide(
      await addField(o, {
        apiName: 'HidPick',
        type: 'picklist',
        picklistValues: [{ apiName: 'P', labelJa: '極秘区分', labelEn: 'Classified' }],
      }),
    );
    await addField(o, { apiName: 'Vis', type: 'text', settings: { length: 100 } });
    await create(o.apiName, { Name: '一号', Hid__c: 'ないしょ話', HidPick__c: 'P' });
    await create(o.apiName, { Name: '二号', Vis__c: 'ないしょ話' });

    expect((await found(o.apiName, 'ないしょ')).sort()).toEqual(['一号', '二号']);
    expect(await found(o.apiName, 'ないしょ', standardA)).toEqual(['二号']);
    expect(await found(o.apiName, '極秘区分')).toEqual(['一号']);
    expect(await found(o.apiName, '極秘区分', standardA)).toEqual([]);
    // Also when only one of the words is in the hidden field.
    expect(await found(o.apiName, '一号 ないしょ', standardA)).toEqual([]);
    expect(await found(o.apiName, '一号', standardA)).toEqual(['一号']);
    const { hits } = (await search('一号', standardA, `&object=${o.apiName}`)).body.sections[0]!;
    expect(Object.keys(hits[0]!.record.fields)).not.toContain('Hid__c');
  });

  it('reads more candidates when field-level security drops many', async () => {
    const o = await createObject();
    await hide(await addField(o, { apiName: 'Hid', type: 'text', settings: { length: 100 } }));
    await addField(o, { apiName: 'Vis', type: 'text', settings: { length: 100 } });
    const word = `こうほ${run}`;
    // 15 visible matches, older than 200 that match only in the hidden field.
    await bulk(o.id, [
      ...Array.from({ length: 15 }, (_, i) => ({ name: `見える${i}`, data: { Vis__c: word } })),
      ...Array.from({ length: 200 }, (_, i) => ({ name: `隠れ${i}`, data: { Hid__c: word } })),
    ]);
    const groups = (await suggest(word, standardA)).body.groups;
    expect(groups[0]!.hits).toHaveLength(SEARCH_LIMITS.suggestLimit);
    expect(groups[0]!.hits.every((h) => h.name.startsWith('見える'))).toBe(true);

    const first = (await search(word, standardA)).body.sections[0]!;
    expect(first.hits.map((h) => h.record.name)).toEqual(
      Array.from({ length: 10 }, (_, i) => `見える${14 - i}`),
    );
    const second = (
      await search(word, standardA, `&object=${o.apiName}&cursor=${first.nextCursor}`)
    ).body.sections[0]!;
    expect(second.hits.map((h) => h.record.name)).toEqual(
      Array.from({ length: 5 }, (_, i) => `見える${4 - i}`),
    );
    expect(second.nextCursor).toBeNull();
    // Only hidden matches: no section at all.
    await owner
      .deleteFrom('records')
      .where('object_id', '=', o.id)
      .where('name', 'like', '見える%')
      .execute();
    expect((await search(word, standardA)).body.sections).toEqual([]);
  });

  it('tenant isolation', async () => {
    const word = `てなんと${run}`;
    await create('Account', { Name: word }, adminA);
    expect(await found('Account', word, adminA)).toEqual([word]);
    expect((await search(word, adminB)).body.sections).toEqual([]);
    expect((await suggest(word, adminB)).body.groups).toEqual([]);
  });
});

describe('search_records() (SECURITY DEFINER)', () => {
  const word = `かんすう${run}`;
  let idA: string;
  let idB: string;
  const ids = () => [A.objectIds.get('Account')!, B.objectIds.get('Account')!];
  const callFunction = (db: Kysely<Database> | Transaction<Database>, w = word) =>
    sql<Record<string, unknown>>`
      select * from search_records(${ids()}::uuid[], ${[w]}::text[], '[[]]'::jsonb, 100)
    `.execute(db);

  beforeAll(async () => {
    idA = await create('Account', { Name: word }, adminA);
    idB = await create('Account', { Name: word }, adminB);
  });

  it('fails without a tenant context', async () => {
    await expect(callFunction(appDb)).rejects.toThrow(/app\.tenant_id is not set/);
    // Also after an earlier transaction of the connection had one (then it is '').
    await withTenant(appDb, A.tenantId, (trx) => callFunction(trx));
    await expect(callFunction(appDb)).rejects.toThrow(/app\.tenant_id is not set/);
  });

  it('returns only ids and ranks of the current tenant, even for ids of another one', async () => {
    for (const w of [word, word.slice(0, 2)]) {
      const a = (await withTenant(appDb, A.tenantId, (trx) => callFunction(trx, w))).rows;
      expect(a.map((r) => r.record_id)).toContain(idA);
      expect(a.map((r) => r.record_id)).not.toContain(idB);
      for (const row of a) expect(Object.keys(row).sort()).toEqual(['rank', 'record_id']);
      const b = (await withTenant(appDb, B.tenantId, (trx) => callFunction(trx, w))).rows;
      expect(b.map((r) => r.record_id)).toContain(idB);
      expect(b.map((r) => r.record_id)).not.toContain(idA);
    }
  });

  it('other roles than the app role may not call it', async () => {
    const role = sql.id(`search_test_${run}`);
    const ROLLBACK = new Error('rollback');
    await expect(
      withTenant(owner, A.tenantId, async (trx) => {
        await sql`create role ${role}`.execute(trx);
        await sql`grant usage on schema public to ${role}`.execute(trx);
        await sql`set local role ${role}`.execute(trx);
        await sql`savepoint s`.execute(trx);
        await expect(callFunction(trx)).rejects.toThrow(
          /permission denied for function search_records/,
        );
        await sql`rollback to savepoint s`.execute(trx);
        // Never leave the role behind.
        throw ROLLBACK;
      }),
    ).rejects.toBe(ROLLBACK);
  });

  it('the app role cannot read the search texts or the helper functions', async () => {
    const asA = <T>(query: { execute(db: Kysely<Database>): Promise<T> }) =>
      withTenant(appDb, A.tenantId, (trx) => query.execute(trx));
    await expect(asA(sql`select * from record_search`)).rejects.toThrow(/permission denied/);
    await expect(
      asA(sql`select * from record_search_content(${A.tenantId}, ${ids()[0]!}, 'x', '{}')`),
    ).rejects.toThrow(/permission denied/);
  });

  it('settings: definer, fixed search_path', async () => {
    const { rows } = await sql<{ prosecdef: boolean; proconfig: string[] }>`
      select prosecdef, proconfig from pg_proc where proname = 'search_records'
    `.execute(owner);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.prosecdef).toBe(true);
    expect(rows[0]!.proconfig).toContain('search_path=pg_catalog, public, pg_temp');
  });
});

describe('time limit', () => {
  it('a search over the limit is stopped: 422 with a message in both languages', async () => {
    // A lock on the search table makes the query wait until the timeout.
    const ROLLBACK = new Error('rollback');
    let status = 0;
    let body: unknown;
    let ms = 0;
    await owner
      .transaction()
      .execute(async (trx) => {
        await sql`lock table record_search in access exclusive mode`.execute(trx);
        const start = Date.now();
        ({ status, body } = await search('さくら'));
        ms = Date.now() - start;
        throw ROLLBACK;
      })
      .catch((error: unknown) => {
        if (error !== ROLLBACK) throw error;
      });
    expect(status).toBe(422);
    expect(body).toMatchObject({
      code: 'SEARCH_TOO_BROAD',
      message: {
        ja: '検索条件をもう少し詳しく入力してください',
        en: 'Please make your search a little more specific.',
      },
    });
    expect(ms).toBeGreaterThanOrEqual(SEARCH_LIMITS.timeoutMs - 50);
    expect(ms).toBeLessThan(SEARCH_LIMITS.timeoutMs + 1_500);
    // The limit ends with the transaction: pooled connections are not affected.
    expect((await search('さくら')).status).toBe(200);
  });
});

describe('recently viewed records', () => {
  const recent = async (token: string) => {
    const res = await call<RecentRecordsResponse>(api, '/search/recent', { token });
    expect(res.status).toBe(200);
    return res.body.records;
  };
  const view = async (object: string, id: string, token: string) =>
    (await call(api, `/records/${object}/${id}/viewed`, { method: 'POST', token })).status;
  const kept = async (userId: string) =>
    (
      await owner
        .selectFrom('recent_records')
        .select('record_id')
        .where('user_id', '=', userId)
        .execute()
    ).length;

  it('newest first, once per record, per user; reading a record does not count', async () => {
    const o = await createObject();
    const a = await create(o.apiName, { Name: 'a' });
    const b = await create(o.apiName, { Name: 'b' });
    for (const id of [a, b, a]) expect(await view(o.apiName, id, standardA)).toBe(204);
    await call(api, `/records/${o.apiName}/${b}`, { token: standardA });
    expect((await recent(standardA)).map((r) => r.name)).toEqual(['a', 'b']);
    expect(await recent(adminA)).toEqual([]);

    // Deleted records and objects that are not readable any more are left out.
    await call(api, `/records/${o.apiName}/${a}`, { method: 'DELETE', token: adminA });
    expect((await recent(standardA)).map((r) => r.name)).toEqual(['b']);
    await call(api, `/metadata/objects/${o.apiName}`, {
      method: 'PATCH',
      token: adminA,
      body: { deploymentStatus: 'in_development' },
    });
    expect(await recent(standardA)).toEqual([]);
    expect(await view(o.apiName, b, standardA)).toBe(404);
    expect(await view('Account', b, adminB)).toBe(404);
  });

  it(`keeps the last ${SEARCH_LIMITS.recentKept} per user and object, shows ${SEARCH_LIMITS.recentLimit}`, async () => {
    const o = await createObject();
    const total = SEARCH_LIMITS.recentKept + 5;
    await bulk(
      o.id,
      Array.from({ length: total }, (_, i) => ({ name: `V${i}` })),
    );
    const records = await owner
      .selectFrom('records')
      .select(['id', 'name'])
      .where('object_id', '=', o.id)
      .orderBy('updated_at')
      .execute();
    for (const r of records.slice(0, -5)) await view(o.apiName, r.id, adminA);
    // Several tabs at once.
    const last = await Promise.all(records.slice(-5).map((r) => view(o.apiName, r.id, adminA)));
    expect(last).toEqual([204, 204, 204, 204, 204]);
    expect(await kept(A.admin.id)).toBe(SEARCH_LIMITS.recentKept);
    // The limit is per object: records of another one do not push these out.
    const second = await createObject();
    const other = await create(second.apiName, { Name: 'other' });
    expect(await view(second.apiName, other, adminA)).toBe(204);
    expect(await kept(A.admin.id)).toBe(SEARCH_LIMITS.recentKept + 1);
    expect((await recent(adminA))[0]?.name).toBe('other');
    await call(api, `/records/${second.apiName}/${other}`, { method: 'DELETE', token: adminA });
    const shown = await recent(adminA);
    expect(shown).toHaveLength(SEARCH_LIMITS.recentLimit);
    expect(shown.slice(5).map((r) => r.name)).toEqual(['V49', 'V48', 'V47', 'V46', 'V45']);
  });
});
