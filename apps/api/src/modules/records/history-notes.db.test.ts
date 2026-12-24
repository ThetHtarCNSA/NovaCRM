/**
 * Field history, notes and attachments of records (Milestone 5-D).
 * Real Nest app + PostgreSQL + files in a temporary folder.
 * Run with: npm run test:db
 */
import { randomUUID } from 'node:crypto';
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  ATTACHMENT_LIMITS,
  type AttachmentListResponse,
  type AttachmentSummary,
  type FieldDetail,
  HISTORY_LIMITS,
  type NoteListResponse,
  type NoteSummary,
  type ObjectDetail,
  type RecordDetail,
  type RecordHistoryResponse,
  type RecordObjectDescribe,
} from '@novacrm/shared';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getEnv } from '../../config/env';
import { createDatabase, type Database } from '../../database/database';
import { withTenant } from '../../database/tenant-context';
import { DATABASE } from '../../database/database.tokens';
import {
  type ApiHarness,
  call,
  createTenantFixture,
  fieldErrors,
  loginToken,
  startApi,
  type TenantFixture,
} from '../../test/api-harness';
import { StorageService } from '../../storage/storage.service';

const owner: Kysely<Database> = createDatabase(getEnv().DATABASE_URL, 2);
const run = randomUUID().slice(0, 8);

let api: ApiHarness;
let A: TenantFixture;
let B: TenantFixture;
let admin: string;
let standard: string;
let adminB: string;

let counter = 0;
const enc = encodeURIComponent;
const recPath = (o: string, id: string, rest = '') => `/records/${enc(o)}/${id}${rest}`;

async function ok<T>(path: string, method: string, body: unknown, token = admin): Promise<T> {
  const res = await call<T>(api, path, { method, token, body });
  if (res.status >= 300) throw new Error(`${method} ${path}: ${JSON.stringify(res.body)}`);
  return res.body;
}

const createObject = (settings: Record<string, unknown> = {}) =>
  ok<ObjectDetail>('/metadata/objects', 'POST', {
    apiName: `Hist_${run}_${++counter}`,
    labelJa: '履歴',
    labelEn: 'History',
    pluralJa: '履歴',
    pluralEn: 'Histories',
    deploymentStatus: 'deployed',
    trackFieldHistory: true,
    notesAndAttachments: true,
    ...settings,
  });
const fieldsPath = (o: string, field?: string) =>
  `/metadata/objects/${enc(o)}/fields${field ? `/${enc(field)}` : ''}`;
const addField = (o: string, body: Record<string, unknown>) =>
  ok<FieldDetail>(fieldsPath(o), 'POST', {
    labelJa: '項目',
    labelEn: 'Field',
    trackHistory: true,
    ...body,
  });
const create = (o: string, data: Record<string, unknown>, token = admin) =>
  ok<RecordDetail>(`/records/${enc(o)}`, 'POST', { data }, token);
const update = (o: string, id: string, data: Record<string, unknown>, token = admin) =>
  ok<RecordDetail>(recPath(o, id), 'PATCH', { data }, token);
const history = (o: string, id: string, query = '', token = admin) =>
  call<RecordHistoryResponse>(api, recPath(o, id, `/history${query}`), { token });

/** History rows in the database, whatever the API shows. */
const historyRows = (recordId: string) =>
  owner
    .selectFrom('record_history')
    .selectAll()
    .where('record_id', '=', recordId)
    .orderBy('seq')
    .execute();

async function upload(
  o: string,
  id: string,
  content: Uint8Array<ArrayBuffer> | string,
  opts: { name?: string; type?: string; token?: string; header?: boolean; field?: string } = {},
) {
  const form = new FormData();
  form.append(
    opts.field ?? 'file',
    new Blob([content], { type: opts.type ?? 'text/plain' }),
    opts.name ?? 'memo.txt',
  );
  const res = await fetch(`${api.baseUrl}${recPath(o, id, '/attachments')}`, {
    method: 'POST',
    headers: {
      cookie: `novacrm_sid=${opts.token ?? admin}`,
      ...(opts.header === false ? {} : { 'x-novacrm-upload': '1' }),
    },
    body: form,
  });
  return { status: res.status, body: (await res.json()) as AttachmentSummary & { code?: string } };
}

const download = (o: string, id: string, attachmentId: string, token = admin) =>
  fetch(`${api.baseUrl}${recPath(o, id, `/attachments/${attachmentId}/download`)}`, {
    headers: { cookie: `novacrm_sid=${token}` },
  });

/** Files of a tenant in the storage folder. */
async function storedFiles(tenantId: string): Promise<string[]> {
  return readdir(join(getEnv().STORAGE_DIR, tenantId)).catch(() => []);
}

async function setObjectPermission(objectId: string, flags: Record<string, boolean>) {
  await owner
    .updateTable('object_permissions')
    .set(flags)
    .where('profile_id', '=', A.profileIds.get('standard_user')!)
    .where('object_id', '=', objectId)
    .execute();
}

beforeAll(async () => {
  A = await createTenantFixture(owner, `hist-${run}-a`);
  B = await createTenantFixture(owner, `hist-${run}-b`);
  api = await startApi();
  [admin, standard, adminB] = await Promise.all([
    loginToken(api, A.admin.email),
    loginToken(api, A.standard.email),
    loginToken(api, B.admin.email),
  ]);
});

afterAll(async () => {
  await api?.app.close();
  await owner.deleteFrom('tenants').where('slug', 'like', `hist-${run}-%`).execute();
  await owner.destroy();
  for (const t of [A, B]) {
    if (t) await rm(join(getEnv().STORAGE_DIR, t.tenantId), { recursive: true, force: true });
  }
});

describe('field history', () => {
  it('writes "Created." and one row per changed tracked field, newest first', async () => {
    const o = await createObject();
    await addField(o.apiName, { apiName: 'Amount', type: 'currency', labelJa: '金額' });
    await addField(o.apiName, { apiName: 'Done', type: 'checkbox' });
    await addField(o.apiName, { apiName: 'Untracked', type: 'text', trackHistory: false });
    const rec = await create(o.apiName, { Name: 'r', Amount__c: '1000' });

    const first = await history(o.apiName, rec.id);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ totalCount: 1, nextCursor: null });
    expect(first.body.entries[0]).toMatchObject({
      event: 'created',
      at: rec.createdAt,
      field: null,
      oldValue: null,
      newValue: null,
      message: { ja: '作成されました。', en: 'Created.' },
      user: { id: A.admin.id },
    });

    const saved = await update(o.apiName, rec.id, {
      Amount__c: '2500',
      Done__c: true,
      Untracked__c: 'x',
      Name: 'renamed (Name is not tracked)',
    });
    const { entries } = (await history(o.apiName, rec.id)).body;
    expect(entries.map((e) => e.field?.apiName ?? null)).toEqual(['Amount__c', 'Done__c', null]);
    expect(entries[0]).toMatchObject({
      event: 'updated',
      at: saved.updatedAt,
      valuesRecorded: true,
      field: { labelJa: '金額', type: 'currency' },
      oldValue: { value: '1000', display: rec.fields.Amount__c!.display },
      newValue: { value: '2500', display: saved.fields.Amount__c!.display },
      message: null,
    });
    expect(entries[1]!.newValue).toEqual({ value: true, display: 'はい' });
    const en = (await history(o.apiName, rec.id, '?locale=en')).body.entries;
    expect(en[1]!.newValue!.display).toBe('Yes');
  });

  it('writes nothing when the values do not change, and records clearing a value', async () => {
    const o = await createObject();
    await addField(o.apiName, { apiName: 'T', type: 'text' });
    await addField(o.apiName, { apiName: 'N', type: 'number' });
    await addField(o.apiName, { apiName: 'G', type: 'geolocation' });
    const geo = { latitude: 35.1, longitude: 139.2 };
    const rec = await create(o.apiName, { Name: 'r', T__c: 'a', N__c: '10', G__c: geo });
    await update(o.apiName, rec.id, { T__c: 'a', N__c: '10', G__c: { ...geo } });
    expect(await historyRows(rec.id)).toHaveLength(1);

    await update(o.apiName, rec.id, { T__c: null });
    expect((await history(o.apiName, rec.id)).body.entries[0]).toMatchObject({
      field: { apiName: 'T__c' },
      oldValue: { value: 'a', display: 'a' },
      newValue: null,
    });
  });

  it('writes nothing while the object does not track; existing rows come back', async () => {
    const o = await createObject({ trackFieldHistory: false });
    await addField(o.apiName, { apiName: 'T', type: 'text' });
    const rec = await create(o.apiName, { Name: 'r', T__c: 'a' });
    await update(o.apiName, rec.id, { T__c: 'b' });
    expect(await historyRows(rec.id)).toEqual([]);
    expect((await history(o.apiName, rec.id)).status).toBe(404);

    const setTracking = (trackFieldHistory: boolean) =>
      ok(`/metadata/objects/${enc(o.apiName)}`, 'PATCH', { trackFieldHistory });
    await setTracking(true);
    await update(o.apiName, rec.id, { T__c: 'c' });
    await setTracking(false);
    expect((await history(o.apiName, rec.id)).status).toBe(404);
    await setTracking(true);
    expect((await history(o.apiName, rec.id)).body.totalCount).toBe(1);
  });

  it('keeps the old rows when track_history of the field is turned off', async () => {
    const o = await createObject();
    await addField(o.apiName, { apiName: 'T', type: 'text' });
    const rec = await create(o.apiName, { Name: 'r', T__c: 'a' });
    await update(o.apiName, rec.id, { T__c: 'b' });
    await ok(fieldsPath(o.apiName, 'T__c'), 'PATCH', { trackHistory: false });
    await update(o.apiName, rec.id, { T__c: 'c' });
    const { entries } = (await history(o.apiName, rec.id)).body;
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ oldValue: { value: 'a' }, newValue: { value: 'b' } });
  });

  it('keeps the history of a soft-deleted record', async () => {
    const o = await createObject();
    await addField(o.apiName, { apiName: 'T', type: 'text' });
    const rec = await create(o.apiName, { Name: 'r', T__c: 'a' });
    await update(o.apiName, rec.id, { T__c: 'b' });
    const before = await historyRows(rec.id);
    expect(before).toHaveLength(2);
    await ok(recPath(o.apiName, rec.id), 'DELETE', {});
    expect(await historyRows(rec.id)).toEqual(before);
    expect((await history(o.apiName, rec.id)).status).toBe(404);
  });

  it('records long, rich and encrypted text without any value', async () => {
    const o = await createObject();
    await addField(o.apiName, { apiName: 'L', type: 'long_text_area' });
    await addField(o.apiName, { apiName: 'R', type: 'rich_text_area' });
    await addField(o.apiName, { apiName: 'E', type: 'encrypted_text' });
    const rec = await create(o.apiName, { Name: 'r', E__c: 'secret-one' });
    // The same text again: another ciphertext, but no change.
    await update(o.apiName, rec.id, { E__c: 'secret-one' });
    expect(await historyRows(rec.id)).toHaveLength(1);

    await update(o.apiName, rec.id, { L__c: 'long', R__c: '<p>rich</p>', E__c: 'secret-two' });
    const { entries } = (await history(o.apiName, rec.id)).body;
    expect(entries.slice(0, 3).map((e) => [e.field!.apiName, e.valuesRecorded])).toEqual([
      ['L__c', false],
      ['R__c', false],
      ['E__c', false],
    ]);
    for (const row of (await historyRows(rec.id)).slice(1)) {
      expect([row.old_value, row.new_value, row.old_display, row.new_display]).toEqual([
        null,
        null,
        null,
        null,
      ]);
    }
  });

  it('keeps picklist labels as they were at the time of the change', async () => {
    const o = await createObject();
    const value = (apiName: string, labelJa: string, labelEn: string) => ({
      apiName,
      labelJa,
      labelEn,
    });
    await addField(o.apiName, {
      apiName: 'P',
      type: 'picklist',
      picklistValues: [value('a', '旧ラベル', 'Old label'), value('b', 'B', 'B')],
    });
    const rec = await create(o.apiName, { Name: 'r', P__c: 'a' });
    await update(o.apiName, rec.id, { P__c: 'b' });
    await ok(fieldsPath(o.apiName, 'P__c'), 'PATCH', {
      picklistValues: [value('a', '新ラベル', 'New label'), value('b', 'B', 'B')],
    });
    expect((await history(o.apiName, rec.id)).body.entries[0]!.oldValue).toEqual({
      value: 'a',
      display: '旧ラベル',
    });
  });

  it('lookups: names of old and new; hidden without read on the object; cleared by a delete', async () => {
    const target = await createObject();
    const o = await createObject();
    await addField(o.apiName, {
      apiName: 'Ref',
      type: 'lookup',
      settings: { related_object_id: target.id },
    });
    const t1 = await create(target.apiName, { Name: '一' });
    const t2 = await create(target.apiName, { Name: '二' });
    const rec = await create(o.apiName, { Name: 'r', Ref__c: t1.id });
    await update(o.apiName, rec.id, { Ref__c: t2.id });
    await ok(recPath(target.apiName, t2.id), 'DELETE', {});

    const { entries } = (await history(o.apiName, rec.id)).body;
    expect(entries).toHaveLength(3);
    expect(entries[0]).toMatchObject({
      oldValue: { value: t2.id, display: '二' },
      newValue: null,
      user: { id: A.admin.id },
    });
    expect(entries[1]).toMatchObject({ oldValue: { display: '一' }, newValue: { display: '二' } });

    await setObjectPermission(target.id, {
      can_read: false,
      can_create: false,
      can_edit: false,
      can_delete: false,
    });
    const hidden = (await history(o.apiName, rec.id, '', standard)).body.entries;
    expect(hidden).toHaveLength(3);
    expect(JSON.stringify(hidden)).not.toMatch(/一|二/);
  });

  it('field-level security: rows of hidden fields are left out and not counted', async () => {
    const o = await createObject();
    await addField(o.apiName, { apiName: 'T', type: 'text' });
    await addField(o.apiName, {
      apiName: 'Hidden',
      type: 'text',
      fieldPermissions: [
        { profileId: A.profileIds.get('standard_user')!, visible: false, readOnly: false },
      ],
    });
    const rec = await create(o.apiName, { Name: 'r' });
    await update(o.apiName, rec.id, { T__c: 'x', Hidden__c: 'top-secret' });
    expect((await history(o.apiName, rec.id)).body.totalCount).toBe(3);
    const seen = await history(o.apiName, rec.id, '', standard);
    expect(seen.body.totalCount).toBe(2);
    expect(JSON.stringify(seen.body)).not.toMatch(/Hidden|top-secret/);
  });

  it('pages newest first; refuses a bad limit or cursor', async () => {
    const o = await createObject();
    await addField(o.apiName, { apiName: 'N', type: 'number' });
    const rec = await create(o.apiName, { Name: 'r', N__c: '0' });
    for (let i = 1; i <= 4; i++) await update(o.apiName, rec.id, { N__c: String(i) });
    const seen: unknown[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const query: string = `?limit=2${cursor ? `&cursor=${cursor}` : ''}`;
      const { body } = await history(o.apiName, rec.id, query);
      expect(body.totalCount).toBe(5);
      seen.push(...body.entries.map((e) => e.newValue?.value ?? e.event));
      cursor = body.nextCursor;
      pages++;
    } while (cursor);
    expect(seen).toEqual(['4', '3', '2', '1', 'created']);
    expect(pages).toBe(3);
    for (const q of ['?limit=0', '?limit=101', '?limit=x', '?cursor=abc', '?cursor=']) {
      expect((await history(o.apiName, rec.id, q)).status).toBe(400);
    }
  });

  it('needs access to the record, in its own tenant; the app role cannot change history', async () => {
    const o = await createObject();
    const rec = await create(o.apiName, { Name: 'r' });
    expect((await history(o.apiName, rec.id, '', adminB)).status).toBe(404);
    expect((await history('Account', rec.id)).status).toBe(404);
    await setObjectPermission(o.id, {
      can_read: false,
      can_create: false,
      can_edit: false,
      can_delete: false,
    });
    expect((await history(o.apiName, rec.id, '', standard)).status).toBe(403);

    const app = api.app.get<Kysely<Database>>(DATABASE);
    const inB = await withTenant(app, B.tenantId, (trx) =>
      trx.selectFrom('record_history').select('id').where('record_id', '=', rec.id).execute(),
    );
    expect(inB).toEqual([]);
    await expect(
      withTenant(app, A.tenantId, (trx) =>
        trx.deleteFrom('record_history').where('record_id', '=', rec.id).execute(),
      ),
    ).rejects.toThrow(/permission denied/);
  });
});

describe('field API: which fields can be tracked', () => {
  const patchTracking = (o: string, field: string, trackHistory = true) =>
    call(api, fieldsPath(o, field), { method: 'PATCH', token: admin, body: { trackHistory } });

  it(`allows ${HISTORY_LIMITS.trackedFieldsPerObject} fields and refuses one more (create, update, at once)`, async () => {
    const o = await createObject();
    for (let i = 1; i < HISTORY_LIMITS.trackedFieldsPerObject; i++) {
      await addField(o.apiName, { apiName: `F${i}`, type: 'text' });
    }
    for (const apiName of ['X', 'Y', 'Z']) {
      await addField(o.apiName, { apiName, type: 'text', trackHistory: false });
    }
    // One place left, three requests at the same time.
    const results = await Promise.all(
      ['X__c', 'Y__c', 'Z__c'].map((f) => patchTracking(o.apiName, f)),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 400, 400]);

    const refused = await call(api, fieldsPath(o.apiName), {
      method: 'POST',
      token: admin,
      body: { apiName: 'More', type: 'text', labelJa: 'a', labelEn: 'a', trackHistory: true },
    });
    expect(refused.status).toBe(400);
    expect(refused.body).toMatchObject({
      code: 'FIELD_HISTORY_LIMIT',
      message: {
        ja: '履歴管理できる項目は1つのオブジェクトにつき20個までです。',
        en: 'An object can track the history of at most 20 fields.',
      },
    });
    expect(fieldErrors(refused.body)).toEqual([
      expect.objectContaining({ path: 'trackHistory', code: 'FIELD_HISTORY_LIMIT' }),
    ]);

    // A tracked field stays editable at the limit; turning one off makes room.
    expect((await patchTracking(o.apiName, 'F1__c')).status).toBe(200);
    expect((await patchTracking(o.apiName, 'F1__c', false)).status).toBe(200);
    await addField(o.apiName, { apiName: 'More', type: 'text' });
  });

  it('refuses formula, roll-up summary and auto number fields', async () => {
    const o = await createObject({ recordNameType: 'auto_number', autoNumberFormat: 'A-{0000}' });
    const detail = await createObject();
    await addField(detail.apiName, {
      apiName: 'Master',
      type: 'master_detail',
      settings: { related_object_id: o.id },
    });
    const bodies = [
      { type: 'formula', settings: { return_type: 'number', formula: '1 + 1' } },
      { type: 'auto_number', settings: { display_format: 'N-{000}' } },
      {
        type: 'roll_up_summary',
        settings: { summarized_object_id: detail.id, function: 'COUNT' },
      },
    ];
    for (const [i, body] of bodies.entries()) {
      const send = (trackHistory: boolean) =>
        call(api, fieldsPath(o.apiName), {
          method: 'POST',
          token: admin,
          body: { apiName: `C${i}`, labelJa: 'a', labelEn: 'a', trackHistory, ...body },
        });
      const refused = await send(true);
      expect([refused.status, refused.body.code]).toEqual([400, 'FIELD_HISTORY_NOT_SUPPORTED']);
      expect((await send(false)).status).toBe(201);
      expect((await patchTracking(o.apiName, `C${i}__c`)).body.code).toBe(
        'FIELD_HISTORY_NOT_SUPPORTED',
      );
    }
    // The record name, while it is an Auto Number.
    expect((await patchTracking(o.apiName, 'Name')).body.code).toBe('FIELD_HISTORY_NOT_SUPPORTED');
    await ok(`/metadata/objects/${enc(o.apiName)}`, 'PATCH', { recordNameType: 'text' });
    expect((await patchTracking(o.apiName, 'Name')).status).toBe(200);
    const rec = await create(o.apiName, { Name: 'before' });
    await update(o.apiName, rec.id, { Name: 'after' });
    expect((await history(o.apiName, rec.id)).body.entries[0]).toMatchObject({
      oldValue: { display: 'before' },
      newValue: { display: 'after' },
    });
    const back = await ok<ObjectDetail>(`/metadata/objects/${enc(o.apiName)}`, 'PATCH', {
      recordNameType: 'auto_number',
      autoNumberFormat: 'A-{0000}',
    });
    expect(back.fields.find((f) => f.isNameField)!.trackHistory).toBe(false);
  });
});

describe('notes', () => {
  it('creates, changes, lists and deletes; needs edit to change and read to list', async () => {
    const o = await createObject();
    const rec = await create(o.apiName, { Name: 'r' });
    const path = recPath(o.apiName, rec.id, '/notes');
    // 32,000 Japanese characters: 96 KB of JSON, near the framework's default limit.
    const body = 'あ'.repeat(32_000);
    const note = await ok<NoteSummary>(path, 'POST', { title: ' 議事録 ', body }, standard);
    expect(note).toMatchObject({ title: '議事録', body, createdBy: { id: A.standard.id } });
    const second = await ok<NoteSummary>(path, 'POST', { title: '2' });
    const changed = await ok<NoteSummary>(`${path}/${note.id}`, 'PATCH', { body: '短い' });
    expect(changed).toMatchObject({
      title: '議事録',
      body: '短い',
      createdBy: { id: A.standard.id },
      updatedBy: { id: A.admin.id },
    });

    const page1 = (await call<NoteListResponse>(api, `${path}?limit=1`, { token: admin })).body;
    expect(page1).toMatchObject({ totalCount: 2, notes: [{ id: second.id }] });
    const page2 = await call<NoteListResponse>(api, `${path}?limit=1&cursor=${page1.nextCursor}`, {
      token: admin,
    });
    expect(page2.body).toMatchObject({ notes: [{ id: note.id }], nextCursor: null });

    await setObjectPermission(o.id, { can_edit: false, can_create: false, can_delete: false });
    const as = (method: string, p: string, b?: unknown) =>
      call(api, p, { method, token: standard, body: b });
    expect((await as('GET', path)).status).toBe(200);
    expect((await as('POST', path, { title: 'x' })).status).toBe(403);
    expect((await as('PATCH', `${path}/${note.id}`, { title: 'x' })).status).toBe(403);
    expect((await as('DELETE', `${path}/${note.id}`)).status).toBe(403);

    expect((await call(api, `${path}/${note.id}`, { method: 'DELETE', token: admin })).status).toBe(
      204,
    );
    expect((await call(api, `${path}/${note.id}`, { method: 'DELETE', token: admin })).status).toBe(
      404,
    );
  });

  it('validates; answers 404 for another record, another tenant, and while the option is off', async () => {
    const o = await createObject();
    const rec = await create(o.apiName, { Name: 'r' });
    const other = await create(o.apiName, { Name: 'other' });
    const path = recPath(o.apiName, rec.id, '/notes');
    const note = await ok<NoteSummary>(path, 'POST', { title: 't' });
    for (const bad of [{}, { title: ' ' }, { title: 'a'.repeat(81) }, { title: 'a\0' }]) {
      expect((await call(api, path, { method: 'POST', token: admin, body: bad })).status).toBe(400);
    }
    const tooLong = { title: 't', body: 'a'.repeat(32_001) };
    expect((await call(api, path, { method: 'POST', token: admin, body: tooLong })).status).toBe(
      400,
    );
    const patch = (p: string, token = admin) =>
      call(api, p, { method: 'PATCH', token, body: { title: 'x' } });
    expect((await patch(recPath(o.apiName, other.id, `/notes/${note.id}`))).status).toBe(404);
    expect((await patch(`${path}/${note.id}`, adminB)).status).toBe(404);

    const describeOf = async () =>
      (
        await call<RecordObjectDescribe>(api, `/records/${enc(o.apiName)}/describe`, {
          token: admin,
        })
      ).body;
    expect(await describeOf()).toMatchObject({
      notesAndAttachments: true,
      trackFieldHistory: true,
    });
    await ok(`/metadata/objects/${enc(o.apiName)}`, 'PATCH', { notesAndAttachments: false });
    expect((await describeOf()).notesAndAttachments).toBe(false);
    expect((await call(api, path, { token: admin })).status).toBe(404);
    expect((await patch(`${path}/${note.id}`)).status).toBe(404);
    expect((await upload(o.apiName, rec.id, 'x')).status).toBe(404);
  });
});

describe('attachments', () => {
  let o: ObjectDetail;
  let rec: RecordDetail;
  beforeAll(async () => {
    o = await createObject();
    rec = await create(o.apiName, { Name: 'r' });
  });

  it('uploads and downloads; the type comes from the content, always as a download', async () => {
    const html = '<script>alert(1)</script>';
    const up = await upload(o.apiName, rec.id, html, {
      name: '見積書 (最終).png',
      type: 'text/html',
      token: standard,
    });
    expect(up.status).toBe(201);
    expect(up.body).toMatchObject({
      fileName: '見積書 (最終).png',
      contentType: 'text/plain',
      sizeBytes: html.length,
      createdBy: { id: A.standard.id },
    });
    const list = await call<AttachmentListResponse>(
      api,
      recPath(o.apiName, rec.id, '/attachments'),
      { token: standard },
    );
    expect(list.body).toEqual({ attachments: [up.body], nextCursor: null, totalCount: 1 });

    const res = await download(o.apiName, rec.id, up.body.id, standard);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(html);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-type')).toMatch(/^text\/plain/);
    expect(res.headers.get('content-length')).toBe(String(html.length));
    const disposition = res.headers.get('content-disposition')!;
    expect(disposition).toMatch(/^attachment;/);
    expect(disposition).toContain(encodeURIComponent('見積書'));
  });

  it('accepts exactly 10 MB and refuses one byte more (413), leaving no file', async () => {
    const before = await storedFiles(A.tenantId);
    const max = new Uint8Array(ATTACHMENT_LIMITS.maxBytes);
    const accepted = await upload(o.apiName, rec.id, max, { name: 'max.bin' });
    expect(accepted.status).toBe(201);
    expect(accepted.body).toMatchObject({
      sizeBytes: 10_485_760,
      contentType: 'application/octet-stream',
    });
    const refused = await upload(o.apiName, rec.id, new Uint8Array(max.length + 1));
    expect(refused.status).toBe(413);
    expect(refused.body).toMatchObject({
      code: 'ATTACHMENT_TOO_LARGE',
      message: {
        ja: 'ファイルサイズは10MB以下にしてください。',
        en: 'The file must be 10 MB or smaller.',
      },
    });
    expect(await storedFiles(A.tenantId)).toHaveLength(before.length + 1);
  });

  it('refuses an empty file, a wrong form, and an upload without the CSRF header', async () => {
    expect((await upload(o.apiName, rec.id, '')).body.code).toBe('ATTACHMENT_EMPTY');
    expect((await upload(o.apiName, rec.id, 'x', { field: 'other' })).body.code).toBe(
      'UPLOAD_INVALID',
    );
    const noHeader = await upload(o.apiName, rec.id, 'x', { header: false });
    expect([noHeader.status, noHeader.body.code]).toEqual([403, 'UPLOAD_HEADER_REQUIRED']);
    // Multipart stays refused everywhere else, also with the header.
    const res = await fetch(`${api.baseUrl}/records/${enc(o.apiName)}`, {
      method: 'POST',
      headers: { cookie: `novacrm_sid=${admin}`, 'x-novacrm-upload': '1' },
      body: new FormData(),
    });
    expect(res.status).toBe(415);
  });

  it('permissions: read to download, edit to upload and delete, own record and tenant only', async () => {
    const obj = await createObject();
    const r = await create(obj.apiName, { Name: 'r' });
    const other = await create(obj.apiName, { Name: 'other' });
    const { body: file } = await upload(obj.apiName, r.id, 'content');
    const del = (token: string, recordId = r.id) =>
      call(api, recPath(obj.apiName, recordId, `/attachments/${file.id}`), {
        method: 'DELETE',
        token,
      });

    expect((await download(obj.apiName, other.id, file.id)).status).toBe(404);
    expect((await del(admin, other.id)).status).toBe(404);
    expect((await download(obj.apiName, r.id, file.id, adminB)).status).toBe(404);
    expect((await download(obj.apiName, r.id, file.id, 'no-session')).status).toBe(401);

    await setObjectPermission(obj.id, { can_edit: false, can_create: false, can_delete: false });
    const files = await storedFiles(A.tenantId);
    expect((await download(obj.apiName, r.id, file.id, standard)).status).toBe(200);
    expect((await upload(obj.apiName, r.id, 'x', { token: standard })).status).toBe(403);
    expect((await upload(obj.apiName, 'not-a-uuid', 'x')).status).toBe(404);
    expect((await del(standard)).status).toBe(403);
    await setObjectPermission(obj.id, { can_read: false });
    expect((await download(obj.apiName, r.id, file.id, standard)).status).toBe(403);
    expect(await storedFiles(A.tenantId)).toEqual(files);
  });

  it('a failed save leaves no file; deleting removes it', async () => {
    const before = await storedFiles(A.tenantId);
    const storage = api.app.get(StorageService);
    const save = storage.save.bind(storage);
    // The record is deleted while the file is being received.
    const doomed = await create(o.apiName, { Name: 'doomed' });
    const spy = vi.spyOn(storage, 'save').mockImplementationOnce(async (key, content) => {
      await save(key, content);
      await ok(recPath(o.apiName, doomed.id), 'DELETE', {});
    });
    try {
      expect((await upload(o.apiName, doomed.id, 'x')).status).toBe(404);
      expect(spy).toHaveBeenCalledOnce();
    } finally {
      spy.mockRestore();
    }
    expect(await storedFiles(A.tenantId)).toEqual(before);

    const { body: file } = await upload(o.apiName, rec.id, 'x');
    expect(await storedFiles(A.tenantId)).toHaveLength(before.length + 1);
    const path = recPath(o.apiName, rec.id, `/attachments/${file.id}`);
    expect((await call(api, path, { method: 'DELETE', token: admin })).status).toBe(204);
    expect(await storedFiles(A.tenantId)).toEqual(before);
    expect((await download(o.apiName, rec.id, file.id)).status).toBe(404);
  });

  it('files stay when the record is soft deleted and go when the object is deleted', async () => {
    const before = await storedFiles(A.tenantId);
    const obj = await createObject();
    const r = await create(obj.apiName, { Name: 'r' });
    const { body: file } = await upload(obj.apiName, r.id, 'x');
    await ok(recPath(obj.apiName, r.id), 'DELETE', {});
    expect(await storedFiles(A.tenantId)).toHaveLength(before.length + 1);
    expect((await download(obj.apiName, r.id, file.id)).status).toBe(404);
    await ok(`/metadata/objects/${enc(obj.apiName)}`, 'DELETE', {});
    expect(await storedFiles(A.tenantId)).toEqual(before);
  });
});

describe('JSON body limit', () => {
  it('saves a full Long Text field in Japanese (393 KB)', async () => {
    const o = await createObject();
    await addField(o.apiName, {
      apiName: 'L',
      type: 'long_text_area',
      settings: { length: 131_072 },
    });
    const text = '漢'.repeat(131_072);
    const rec = await create(o.apiName, { Name: 'r', L__c: text });
    expect(rec.fields.L__c!.value).toBe(text);
  });
});
