/**
 * Relationships between records (Milestone 5-A): related lists (count, first
 * rows, "View All" paging, permissions and FLS), delete-preview, the delete
 * rules (lookup clear / restrict, master-detail cascade on 2 levels with one
 * delete batch, soft-deleted children ignored), the cascade's depth and cycle
 * guards, master-detail sharing, reparenting and tenant isolation.
 * Real Nest app + PostgreSQL. Run with: npm run test:db
 */
import { randomUUID } from 'node:crypto';
import type {
  FieldDetail,
  Navigation,
  ObjectDetail,
  RecordDeletePreview,
  RecordDeleteResult,
  RecordDetail,
  RelatedListPage,
  RelatedListsResponse,
} from '@novacrm/shared';
import { type Kysely, sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getEnv } from '../../config/env';
import { createDatabase, type Database } from '../../database/database';
import {
  type ApiHarness,
  call,
  createTenantFixture,
  fieldErrors,
  loginToken,
  startApi,
  type TenantFixture,
} from '../../test/api-harness';

const owner: Kysely<Database> = createDatabase(getEnv().DATABASE_URL, 2);
const run = randomUUID().slice(0, 8);

let api: ApiHarness;
let A: TenantFixture;
let B: TenantFixture;
let adminA: string;
let standardA: string;
let adminB: string;

let counter = 0;
const uniqueName = () => `Rel_${run}_${++counter}`;
const recPath = (o: string, id?: string) =>
  `/records/${encodeURIComponent(o)}${id ? `/${id}` : ''}`;

async function createObject(labels: {
  ja: string;
  en: string;
  pluralEn: string;
}): Promise<ObjectDetail> {
  const res = await call<ObjectDetail>(api, '/metadata/objects', {
    method: 'POST',
    token: adminA,
    body: {
      apiName: uniqueName(),
      labelJa: labels.ja,
      labelEn: labels.en,
      pluralJa: labels.ja,
      pluralEn: labels.pluralEn,
      deploymentStatus: 'deployed',
    },
  });
  if (res.status !== 201) throw new Error(`create object failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

async function addField(o: string, body: Record<string, unknown>): Promise<FieldDetail> {
  const res = await call<FieldDetail>(api, `/metadata/objects/${encodeURIComponent(o)}/fields`, {
    method: 'POST',
    token: adminA,
    body: { labelJa: '項目', labelEn: 'Field', ...body },
  });
  if (res.status !== 201) throw new Error(`create field failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

const masterDetail = (apiName: string, master: ObjectDetail, settings = {}) => ({
  apiName,
  type: 'master_detail',
  settings: { related_object_id: master.id, ...settings },
});
const lookup = (apiName: string, target: string, settings = {}) => ({
  apiName,
  type: 'lookup',
  settings: { related_object_id: target, ...settings },
});

function post(o: string, data: Record<string, unknown>, token = adminA) {
  return call<RecordDetail>(api, recPath(o), { method: 'POST', token, body: { data } });
}

async function created(o: string, data: Record<string, unknown>, token = adminA) {
  const res = await post(o, data, token);
  if (res.status !== 201) throw new Error(`create record failed: ${JSON.stringify(res.body)}`);
  return res.body;
}

function patch(o: string, id: string, data: Record<string, unknown>, token = adminA) {
  return call<RecordDetail>(api, recPath(o, id), { method: 'PATCH', token, body: { data } });
}

function remove(o: string, id: string, token = adminA) {
  return call<RecordDeleteResult>(api, recPath(o, id), { method: 'DELETE', token });
}

function preview(o: string, id: string, token = adminA) {
  return call<RecordDeletePreview>(api, `${recPath(o, id)}/delete-preview`, { token });
}

function related(o: string, id: string, token = adminA, query = '') {
  return call<RelatedListsResponse>(api, `${recPath(o, id)}/related${query}`, { token });
}

function relatedPage(
  o: string,
  id: string,
  child: string,
  field: string,
  query = '',
  token = adminA,
) {
  return call<RelatedListPage>(
    api,
    `${recPath(o, id)}/related/${encodeURIComponent(child)}/${encodeURIComponent(field)}${query}`,
    { token },
  );
}

async function stored(id: string) {
  return owner
    .selectFrom('records')
    .select(['data', 'is_deleted', 'deleted_at', 'deleted_by', 'delete_batch_id'])
    .where('id', '=', id)
    .executeTakeFirstOrThrow();
}

async function setPermission(
  objectId: string,
  profile: string,
  flags: { can_read?: boolean; can_create?: boolean; can_edit?: boolean; can_delete?: boolean },
) {
  await owner
    .updateTable('object_permissions')
    .set(flags)
    .where('profile_id', '=', A.profileIds.get(profile)!)
    .where('object_id', '=', objectId)
    .execute();
}

// Project ← Task (master-detail, read/write) ← Sub (master-detail, read only, reparenting).
// Invoice → Project (lookup restrict) and Memo → Project (lookup clear); Blocker → Task (restrict).
let Proj: ObjectDetail;
let Task: ObjectDetail;
let Sub: ObjectDetail;
let Invoice: ObjectDetail;
let Memo: ObjectDetail;
let Blocker: ObjectDetail;

beforeAll(async () => {
  A = await createTenantFixture(owner, `rel-${run}-a`);
  B = await createTenantFixture(owner, `rel-${run}-b`);
  api = await startApi();
  adminA = await loginToken(api, A.admin.email);
  standardA = await loginToken(api, A.standard.email);
  adminB = await loginToken(api, B.admin.email);

  Proj = await createObject({ ja: 'プロジェクト', en: 'Project', pluralEn: 'Projects' });
  Task = await createObject({ ja: 'タスク', en: 'Task', pluralEn: 'Tasks' });
  Sub = await createObject({ ja: 'サブタスク', en: 'Subtask', pluralEn: 'Subtasks' });
  Invoice = await createObject({ ja: '請求書', en: 'Invoice', pluralEn: 'Invoices' });
  Memo = await createObject({ ja: 'メモ', en: 'Memo', pluralEn: 'Memos' });
  Blocker = await createObject({ ja: 'ブロッカー', en: 'Blocker', pluralEn: 'Blockers' });

  await addField(
    Task.apiName,
    masterDetail('Proj', Proj, { related_list_label_ja: '作業', related_list_label_en: 'Work' }),
  );
  await addField(Task.apiName, { apiName: 'Hours', type: 'number' });
  await addField(
    Sub.apiName,
    masterDetail('Task', Task, { sharing: 'read_only', allow_reparenting: true }),
  );
  await addField(Invoice.apiName, lookup('Proj', Proj.id, { on_delete: 'restrict' }));
  await addField(Memo.apiName, lookup('Proj', Proj.id));
  await addField(Blocker.apiName, lookup('Task', Task.id, { on_delete: 'restrict' }));
});

afterAll(async () => {
  await api?.app.close();
  await owner.deleteFrom('tenants').where('slug', 'like', `rel-${run}-%`).execute();
  await owner.destroy();
});

/** A project with `tasks` tasks, each with `subs` subtasks. */
async function projectTree(tasks: number, subs: number) {
  const proj = await created(Proj.apiName, { Name: `P${++counter}` });
  const taskIds: string[] = [];
  const subIds: string[] = [];
  for (let t = 0; t < tasks; t++) {
    const task = await created(Task.apiName, { Name: `T${t}`, Proj__c: proj.id });
    taskIds.push(task.id);
    for (let s = 0; s < subs; s++) {
      subIds.push((await created(Sub.apiName, { Name: `S${t}-${s}`, Task__c: task.id })).id);
    }
  }
  return { proj, taskIds, subIds };
}

// ----------------------------------------------------------------------------------------

describe('lookup: on_delete = clear', () => {
  it('deleting an account clears Contact.Account; the contact stays', async () => {
    const account = await created('Account', { Name: '株式会社クリア' });
    const contacts = [
      await created('Contact', { Name: '山田', Account: account.id }),
      await created('Contact', { Name: '佐藤', Account: account.id }),
    ];
    const other = await created('Contact', {
      Name: '別',
      Account: (await created('Account', { Name: 'x' })).id,
    });

    const pre = await preview('Account', account.id);
    expect(pre.status).toBe(200);
    expect(pre.body.canDelete).toBe(true);
    expect(pre.body.cascade).toEqual([]);
    expect(pre.body.blocking).toEqual([]);
    expect(pre.body.cleared).toEqual([
      expect.objectContaining({ objectApiName: 'Contact', fieldApiName: 'Account', count: 2 }),
    ]);

    const del = await remove('Account', account.id);
    expect(del.status).toBe(200);
    expect(del.body.deletedCount).toBe(1);
    expect(del.body.cleared).toEqual([
      expect.objectContaining({ objectApiName: 'Contact', count: 2 }),
    ]);
    expect(del.body.message).toEqual({
      ja: '「株式会社クリア」を削除しました。',
      en: '"株式会社クリア" was deleted.',
    });
    for (const c of contacts) {
      const row = await stored(c.id);
      expect(row.is_deleted).toBe(false);
      expect(row.data).not.toHaveProperty('Account');
    }
    expect((await stored(other.id)).data).toHaveProperty('Account');
  });
});

describe('lookup: on_delete = restrict', () => {
  it('refuses the delete with 409 naming the child object and count; nothing changes', async () => {
    const { proj, taskIds } = await projectTree(1, 0);
    await created(Invoice.apiName, { Name: 'I1', Proj__c: proj.id });
    await created(Invoice.apiName, { Name: 'I2', Proj__c: proj.id });
    const memo = await created(Memo.apiName, { Name: 'M', Proj__c: proj.id });

    const pre = await preview(Proj.apiName, proj.id);
    expect(pre.body.canDelete).toBe(false);
    expect(pre.body.blocking).toEqual([
      expect.objectContaining({
        objectApiName: Invoice.apiName,
        fieldApiName: 'Proj__c',
        count: 2,
      }),
    ]);
    expect(pre.body.cleared).toEqual([
      expect.objectContaining({ objectApiName: Memo.apiName, count: 1 }),
    ]);

    const del = await remove(Proj.apiName, proj.id);
    expect(del.status).toBe(409);
    const body = del.body as unknown as {
      code: string;
      message: { ja: string; en: string };
      details: { blocking: { objectApiName: string; count: number }[] };
    };
    expect(body.code).toBe('RECORD_DELETE_RESTRICTED');
    expect(body.message.ja).toContain('請求書 2件');
    expect(body.message.en).toContain('2 Invoices');
    expect(body.details.blocking).toEqual([
      expect.objectContaining({ objectApiName: Invoice.apiName, count: 2 }),
    ]);
    // All or nothing: no cascade, the memo keeps its lookup.
    expect((await stored(proj.id)).is_deleted).toBe(false);
    expect((await stored(taskIds[0]!)).is_deleted).toBe(false);
    expect((await stored(memo.id)).data).toHaveProperty('Proj__c', proj.id);
  });

  it('soft-deleted children never block (nor count in previews and related lists)', async () => {
    const { proj } = await projectTree(0, 0);
    const invoice = await created(Invoice.apiName, { Name: 'I', Proj__c: proj.id });
    expect((await preview(Proj.apiName, proj.id)).body.canDelete).toBe(false);

    expect((await remove(Invoice.apiName, invoice.id)).status).toBe(200);
    const pre = await preview(Proj.apiName, proj.id);
    expect(pre.body).toEqual({ canDelete: true, cascade: [], cleared: [], blocking: [] });
    const lists = await related(Proj.apiName, proj.id);
    const invoices = lists.body.relatedLists.find((l) => l.objectApiName === Invoice.apiName);
    expect(invoices?.totalCount).toBe(0);
    expect((await remove(Proj.apiName, proj.id)).status).toBe(200);
  });

  it('a restrict lookup to a detail that would be cascaded blocks the master delete', async () => {
    const { proj, taskIds } = await projectTree(2, 0);
    await created(Blocker.apiName, { Name: 'B', Task__c: taskIds[1] });
    const del = await remove(Proj.apiName, proj.id);
    expect(del.status).toBe(409);
    expect((del.body as unknown as { message: { ja: string } }).message.ja).toContain(
      'ブロッカー 1件',
    );
    expect((await stored(proj.id)).is_deleted).toBe(false);
  });
});

describe('master-detail: cascade delete', () => {
  it('deletes the details on 2 levels with one delete batch', async () => {
    const { proj, taskIds, subIds } = await projectTree(2, 2);
    const untouched = await projectTree(1, 1);

    const pre = await preview(Proj.apiName, proj.id);
    expect(pre.body.canDelete).toBe(true);
    expect(pre.body.cascade).toEqual([
      expect.objectContaining({ objectApiName: Task.apiName, fieldApiName: 'Proj__c', count: 2 }),
      expect.objectContaining({ objectApiName: Sub.apiName, fieldApiName: 'Task__c', count: 4 }),
    ]);

    const del = await remove(Proj.apiName, proj.id);
    expect(del.status).toBe(200);
    expect(del.body.deletedCount).toBe(7);
    expect(del.body.cascade.map((c) => c.count)).toEqual([2, 4]);
    expect(del.body.message.ja).toBe(
      `「${proj.name}」を削除しました。関連する タスク 2件、サブタスク 4件 も削除されました。`,
    );
    expect(del.body.message.en).toBe(
      `"${proj.name}" was deleted. Also deleted: 2 Tasks, 4 Subtasks.`,
    );

    for (const id of [proj.id, ...taskIds, ...subIds]) {
      const row = await stored(id);
      expect(row.is_deleted).toBe(true);
      expect(row.deleted_by).toBe(A.admin.id);
      expect(row.deleted_at).toBeInstanceOf(Date);
      expect(row.delete_batch_id).toBe(del.body.deleteBatchId);
    }
    for (const id of [untouched.proj.id, ...untouched.taskIds, ...untouched.subIds]) {
      const row = await stored(id);
      expect(row.is_deleted).toBe(false);
      expect(row.delete_batch_id).toBeNull();
    }
    expect((await call(api, recPath(Task.apiName, taskIds[0]), { token: adminA })).status).toBe(
      404,
    );
  });

  it('deleting a detail deletes its own details only; a later delete gets a new batch', async () => {
    const { proj, taskIds, subIds } = await projectTree(2, 1);
    const first = await remove(Task.apiName, taskIds[0]!);
    expect(first.body.deletedCount).toBe(2);
    expect((await stored(subIds[0]!)).is_deleted).toBe(true);
    expect((await stored(subIds[1]!)).is_deleted).toBe(false);

    const second = await remove(Proj.apiName, proj.id);
    expect(second.body.deletedCount).toBe(3);
    expect(second.body.deleteBatchId).not.toBe(first.body.deleteBatchId);
    // The task deleted earlier keeps its own batch.
    expect((await stored(taskIds[0]!)).delete_batch_id).toBe(first.body.deleteBatchId);
  });

  it('cascades need no delete permission on the detail objects (Salesforce)', async () => {
    await setPermission(Proj.id, 'standard_user', { can_delete: true });
    try {
      const { proj, taskIds } = await projectTree(1, 0);
      // Standard User has no delete permission on Task.
      expect((await remove(Task.apiName, taskIds[0]!, standardA)).status).toBe(403);
      const del = await remove(Proj.apiName, proj.id, standardA);
      expect(del.status).toBe(200);
      expect((await stored(taskIds[0]!)).is_deleted).toBe(true);
    } finally {
      await setPermission(Proj.id, 'standard_user', { can_delete: false });
    }
  });
});

describe('cascade guards (broken metadata)', () => {
  /** Turns a lookup into a master-detail behind the field API's back. */
  async function forceMasterDetail(field: FieldDetail) {
    await owner
      .updateTable('field_definitions')
      .set({
        type: 'master_detail',
        required: true,
        config: sql`(config - 'on_delete') || '{"sharing":"read_write","allow_reparenting":false}'`,
      })
      .where('id', '=', field.id)
      .execute();
  }

  it('a cycle of master-detail records ends (each record is visited once)', async () => {
    const X = await createObject({ ja: 'X', en: 'X', pluralEn: 'Xs' });
    const Y = await createObject({ ja: 'Y', en: 'Y', pluralEn: 'Ys' });
    await addField(Y.apiName, masterDetail('X', X));
    const toY = await addField(X.apiName, lookup('Y', Y.id));
    const x = await created(X.apiName, { Name: 'x' });
    const y = await created(Y.apiName, { Name: 'y', X__c: x.id });
    expect((await patch(X.apiName, x.id, { Y__c: y.id })).status).toBe(200);
    await forceMasterDetail(toY);

    const del = await remove(X.apiName, x.id);
    expect(del.status).toBe(200);
    expect(del.body.deletedCount).toBe(2);
    expect((await stored(y.id)).is_deleted).toBe(true);
  });

  it('a chain deeper than 3 levels is refused (500), nothing deleted', async () => {
    const D1 = await createObject({ ja: 'D1', en: 'D1', pluralEn: 'D1s' });
    const D2 = await createObject({ ja: 'D2', en: 'D2', pluralEn: 'D2s' });
    const D3 = await createObject({ ja: 'D3', en: 'D3', pluralEn: 'D3s' });
    const D4 = await createObject({ ja: 'D4', en: 'D4', pluralEn: 'D4s' });
    await addField(D2.apiName, masterDetail('M', D1));
    await addField(D3.apiName, masterDetail('M', D2));
    const toD3 = await addField(D4.apiName, lookup('M', D3.id));
    const d1 = await created(D1.apiName, { Name: '1' });
    const d2 = await created(D2.apiName, { Name: '2', M__c: d1.id });
    const d3 = await created(D3.apiName, { Name: '3', M__c: d2.id });
    const d4 = await created(D4.apiName, { Name: '4', M__c: d3.id });
    await forceMasterDetail(toD3);

    expect((await remove(D1.apiName, d1.id)).status).toBe(500);
    for (const id of [d1.id, d2.id, d3.id, d4.id]) {
      expect((await stored(id)).is_deleted).toBe(false);
    }
    // A 3-level chain is fine.
    expect((await remove(D2.apiName, d2.id)).body.deletedCount).toBe(3);
  });
});

describe('related lists', () => {
  it('one list per child relationship: label, columns, count and the newest 5 rows', async () => {
    const { proj, taskIds } = await projectTree(7, 0);
    await created(Memo.apiName, { Name: 'M', Proj__c: proj.id });
    const deleted = await created(Task.apiName, { Name: 'gone', Proj__c: proj.id });
    await remove(Task.apiName, deleted.id);

    const res = await related(Proj.apiName, proj.id);
    expect(res.status).toBe(200);
    const lists = res.body.relatedLists;
    expect(lists.map((l) => l.objectApiName)).toEqual([
      Task.apiName,
      Invoice.apiName,
      Memo.apiName,
    ]);
    const tasks = lists[0]!;
    expect(tasks).toMatchObject({
      fieldApiName: 'Proj__c',
      type: 'master_detail',
      labelJa: '作業',
      labelEn: 'Work',
      totalCount: 7,
      canCreate: true,
    });
    expect(tasks.columns[0]).toBe('Name');
    expect(tasks.columns).not.toContain('Proj__c');
    expect(tasks.records).toHaveLength(5);
    // Newest first.
    expect(tasks.records.map((r) => r.id)).toEqual(taskIds.slice(2).reverse());
    expect(lists[1]).toMatchObject({ type: 'lookup', labelJa: '請求書', totalCount: 0 });
    expect(lists[2]).toMatchObject({ labelEn: 'Memos', totalCount: 1 });

    // Standard objects: Account → Contacts / Opportunities with their related list labels.
    const account = await created('Account', { Name: 'R' });
    await created('Contact', { Name: 'c', Account: account.id });
    const accountLists = (await related('Account', account.id)).body.relatedLists;
    expect(accountLists.slice(0, 2)).toEqual([
      expect.objectContaining({ objectApiName: 'Contact', labelJa: '取引先責任者', totalCount: 1 }),
      expect.objectContaining({ objectApiName: 'Opportunity', labelEn: 'Opportunities' }),
    ]);
  });

  it('View All pages through every child with the list query parameters', async () => {
    const { proj, taskIds } = await projectTree(7, 0);
    const first = await relatedPage(Proj.apiName, proj.id, Task.apiName, 'proj__c', '?limit=3');
    expect(first.status).toBe(200);
    expect(first.body.totalCount).toBe(7);
    expect(first.body.relatedList).toMatchObject({ objectApiName: Task.apiName, labelJa: '作業' });
    const seen = first.body.records.map((r) => r.id);
    let cursor = first.body.nextCursor;
    while (cursor) {
      const next = await relatedPage(
        Proj.apiName,
        proj.id,
        Task.apiName,
        'Proj__c',
        `?limit=3&cursor=${encodeURIComponent(cursor)}`,
      );
      seen.push(...next.body.records.map((r) => r.id));
      cursor = next.body.nextCursor;
    }
    expect(seen.sort()).toEqual([...taskIds].sort());

    const sorted = await relatedPage(
      Proj.apiName,
      proj.id,
      Task.apiName,
      'Proj__c',
      '?sort=Name&dir=asc&q=T6',
    );
    expect(sorted.body.records.map((r) => r.name)).toEqual(['T6']);

    expect((await relatedPage(Proj.apiName, proj.id, Task.apiName, 'Nope__c')).status).toBe(404);
    expect((await relatedPage(Proj.apiName, proj.id, 'Account', 'Proj__c')).status).toBe(404);
  });

  it('hides lists of unreadable child objects and of relationship fields hidden by FLS', async () => {
    const { proj } = await projectTree(1, 0);
    const memoField = (
      await call<FieldDetail>(api, `/metadata/objects/${Memo.apiName}/fields/Proj__c`, {
        token: adminA,
      })
    ).body;
    const standardProfile = A.profileIds.get('standard_user')!;

    const names = async () =>
      (await related(Proj.apiName, proj.id, standardA)).body.relatedLists.map(
        (l) => l.objectApiName,
      );
    expect(await names()).toEqual([Task.apiName, Invoice.apiName, Memo.apiName]);

    await setPermission(Invoice.id, 'standard_user', {
      can_read: false,
      can_create: false,
      can_edit: false,
    });
    await call(api, `/metadata/objects/${Memo.apiName}/fields/Proj__c`, {
      method: 'PATCH',
      token: adminA,
      body: { fieldPermissions: [{ profileId: standardProfile, visible: false, readOnly: false }] },
    });
    try {
      expect(await names()).toEqual([Task.apiName]);
      expect(
        (await relatedPage(Proj.apiName, proj.id, Memo.apiName, 'Proj__c', '', standardA)).status,
      ).toBe(404);
      // The admin still sees every list.
      expect((await related(Proj.apiName, proj.id)).body.relatedLists).toHaveLength(3);
    } finally {
      await setPermission(Invoice.id, 'standard_user', {
        can_read: true,
        can_create: true,
        can_edit: true,
      });
      await call(api, `/metadata/objects/${Memo.apiName}/fields/Proj__c`, {
        method: 'PATCH',
        token: adminA,
        body: {
          fieldPermissions: memoField.fieldPermissions
            .filter((p) => p.profileId === standardProfile)
            .map((p) => ({ profileId: p.profileId, visible: p.visible, readOnly: p.readOnly })),
        },
      });
    }
  });
});

describe('master-detail: sharing follows the master', () => {
  it('reading details needs read on the master', async () => {
    const { proj, taskIds } = await projectTree(1, 1);
    expect((await call(api, recPath(Task.apiName, taskIds[0]), { token: standardA })).status).toBe(
      200,
    );
    await setPermission(Proj.id, 'standard_user', {
      can_read: false,
      can_create: false,
      can_edit: false,
    });
    try {
      expect(
        (await call(api, recPath(Task.apiName, taskIds[0]), { token: standardA })).status,
      ).toBe(403);
      expect((await call(api, recPath(Task.apiName), { token: standardA })).status).toBe(403);
      // Up the chain: subtasks need their task, which needs its project.
      expect((await call(api, recPath(Sub.apiName), { token: standardA })).status).toBe(403);
      // The tab of a detail object is hidden too.
      const tabs = await call<Navigation>(api, '/navigation/tabs', { token: standardA });
      expect(tabs.body.tabs.map((t) => t.apiName)).not.toContain(Task.apiName);
    } finally {
      await setPermission(Proj.id, 'standard_user', {
        can_read: true,
        can_create: true,
        can_edit: true,
      });
    }
    expect((await related(Proj.apiName, proj.id, standardA)).status).toBe(200);
  });

  it('read/write sharing: creating or editing a detail needs edit on the master', async () => {
    const { proj, taskIds } = await projectTree(1, 0);
    await setPermission(Proj.id, 'standard_user', { can_edit: false });
    try {
      expect((await post(Task.apiName, { Name: 't', Proj__c: proj.id }, standardA)).status).toBe(
        403,
      );
      expect((await patch(Task.apiName, taskIds[0]!, { Name: 'x' }, standardA)).status).toBe(403);
      // Reading still works.
      expect(
        (await call(api, recPath(Task.apiName, taskIds[0]), { token: standardA })).status,
      ).toBe(200);
      const lists = (await related(Proj.apiName, proj.id, standardA)).body.relatedLists;
      expect(lists.find((l) => l.objectApiName === Task.apiName)?.canCreate).toBe(false);
    } finally {
      await setPermission(Proj.id, 'standard_user', { can_edit: true });
    }
    expect((await post(Task.apiName, { Name: 't', Proj__c: proj.id }, standardA)).status).toBe(201);
  });

  it('read-only sharing: read on the master is enough to create and edit details', async () => {
    const { taskIds, subIds } = await projectTree(1, 1);
    await setPermission(Task.id, 'standard_user', { can_edit: false });
    try {
      expect((await post(Sub.apiName, { Name: 's', Task__c: taskIds[0] }, standardA)).status).toBe(
        201,
      );
      expect((await patch(Sub.apiName, subIds[0]!, { Name: 'x' }, standardA)).status).toBe(200);
    } finally {
      await setPermission(Task.id, 'standard_user', { can_edit: true });
    }
  });
});

describe('master-detail: reparenting', () => {
  it('not allowed: changing the master answers 409 with the field error in ja/en', async () => {
    const a = await projectTree(1, 0);
    const b = await projectTree(0, 0);
    const res = await patch(Task.apiName, a.taskIds[0]!, { Proj__c: b.proj.id });
    expect(res.status).toBe(409);
    const body = res.body as unknown as {
      code: string;
      details: { fields: { path: string; code: string; message: { ja: string; en: string } }[] };
    };
    expect(body.code).toBe('RECORD_REPARENTING_NOT_ALLOWED');
    expect(body.details.fields).toEqual([
      {
        path: 'data.Proj__c',
        code: 'RECORD_REPARENTING_NOT_ALLOWED',
        message: {
          ja: expect.stringContaining('親の付け替え') as string,
          en: expect.stringContaining('reparenting') as string,
        },
      },
    ]);
    expect((await stored(a.taskIds[0]!)).data).toHaveProperty('Proj__c', a.proj.id);
    // Same master again, or other fields: fine.
    expect(
      (await patch(Task.apiName, a.taskIds[0]!, { Proj__c: a.proj.id, Name: 'n' })).status,
    ).toBe(200);
    expect(fieldErrors(res.body)).toHaveLength(1);
  });

  it('allowed: the detail moves to another master', async () => {
    const { taskIds, subIds } = await projectTree(2, 1);
    const res = await patch(Sub.apiName, subIds[0]!, { Task__c: taskIds[1] });
    expect(res.status).toBe(200);
    expect(res.body.fields.Task__c?.value).toBe(taskIds[1]);
  });
});

describe('tenant isolation', () => {
  it("tenant B cannot list related records, preview or delete tenant A's records", async () => {
    const account = await created('Account', { Name: 'A only' });
    const contact = await created('Contact', { Name: 'c', Account: account.id });
    expect((await related('Account', account.id, adminB)).status).toBe(404);
    expect(
      (await relatedPage('Account', account.id, 'Contact', 'Account', '', adminB)).status,
    ).toBe(404);
    expect((await preview('Account', account.id, adminB)).status).toBe(404);
    expect((await remove('Account', account.id, adminB)).status).toBe(404);
    expect((await stored(account.id)).is_deleted).toBe(false);
    expect((await stored(contact.id)).data).toHaveProperty('Account', account.id);

    // Tenant B's own account with the same id space: its related list never shows A's contacts.
    const bAccount = (
      await call<RecordDetail>(api, recPath('Account'), {
        method: 'POST',
        token: adminB,
        body: { data: { Name: 'B' } },
      })
    ).body;
    const bLists = (await related('Account', bAccount.id, adminB)).body.relatedLists;
    expect(bLists.find((l) => l.objectApiName === 'Contact')?.totalCount).toBe(0);
  });
});
