/**
 * ToDos and events (Milestone 6-D): real Nest app + PostgreSQL.
 * Run with: npm run test:db
 */
import { randomUUID } from 'node:crypto';
import {
  type ActivityListResponse,
  type ActivityRelatedObject,
  type AuthMe,
  type MyTasksResponse,
  type ObjectDetail,
  type ProfileObjectPermissions,
  type ProfileSummary,
  type RecordDetail,
  type RecordObjectDescribe,
  type TaskSummary,
  type ActivitySummary,
  tenantToday,
} from '@novacrm/shared';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../../common/password';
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
  TEST_PASSWORD,
  type TenantFixture,
} from '../../test/api-harness';

const owner: Kysely<Database> = createDatabase(getEnv().DATABASE_URL, 2);
const run = randomUUID().slice(0, 8);
const DAY = 86_400_000;
const day = (offset: number) => tenantToday(new Date(Date.now() + offset * DAY));
const instant = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();

let api: ApiHarness;
let A: TenantFixture;
let B: TenantFixture;
let readOnly: { id: string; email: string };
let admin: string;
let standard: string;
let reader: string;
let adminB: string;
let counter = 0;

async function ok<T>(method: string, path: string, body: unknown, token = admin): Promise<T> {
  const res = await call<T>(api, path, { method, token, body });
  if (res.status >= 300) throw new Error(`${method} ${path}: ${JSON.stringify(res.body)}`);
  return res.body;
}
const record = (object: string, data: Record<string, unknown> = {}, token = admin) =>
  ok<RecordDetail>(
    'POST',
    `/records/${object}`,
    { data: { Name: `r${++counter}`, ...data } },
    token,
  );
const task = (body: Record<string, unknown> = {}, token = admin) =>
  ok<TaskSummary>(
    'POST',
    '/activities',
    { kind: 'task', subject: `t${++counter}`, ...body },
    token,
  );
const event = (body: Record<string, unknown> = {}, token = admin) =>
  ok<ActivitySummary>(
    'POST',
    '/activities',
    { kind: 'event', subject: `e${++counter}`, start: instant(1), end: instant(2), ...body },
    token,
  );
const post = (body: unknown, token = admin) =>
  call(api, '/activities', { method: 'POST', token, body });
const patch = (id: string, body: unknown, token = admin) =>
  call<ActivitySummary>(api, `/activities/${id}`, { method: 'PATCH', token, body });
const remove = (id: string, token = admin) =>
  call(api, `/activities/${id}`, { method: 'DELETE', token });
const get = (id: string, token = admin) =>
  call<ActivitySummary>(api, `/activities/${id}`, { token });
const complete = (id: string, completed: boolean, token = admin) =>
  call<TaskSummary>(api, `/activities/${id}/completed`, {
    method: 'PUT',
    token,
    body: { completed },
  });
const timeline = (object: string, id: string, query: string, token = admin) =>
  call<ActivityListResponse>(api, `/records/${object}/${id}/activities?${query}`, { token });
const subjects = async (object: string, id: string, section = 'upcoming', token = admin) => {
  const res = await timeline(object, id, `section=${section}&limit=100`, token);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  expect(res.body.totalCount).toBe(res.body.activities.length);
  return res.body.activities.map((a) => a.subject);
};
const myTasks = async (token = admin) =>
  (await call<MyTasksResponse>(api, '/activities/my-tasks', { token })).body;

async function setAccess(
  profile: string,
  objectId: string,
  flags: Partial<Record<'can_read' | 'can_create' | 'can_edit' | 'can_delete', boolean>>,
) {
  await owner
    .updateTable('object_permissions')
    .set(flags)
    .where('profile_id', '=', A.profileIds.get(profile)!)
    .where('object_id', '=', objectId)
    .execute();
}
const setEditActivities = (profile: string, value: boolean) =>
  owner
    .updateTable('profiles')
    .set({ edit_activities: value })
    .where('id', '=', A.profileIds.get(profile)!)
    .execute();
const createObject = (settings: Record<string, unknown> = {}) =>
  ok<ObjectDetail>('POST', '/metadata/objects', {
    apiName: `Act_${run}_${++counter}`,
    labelJa: '活動テスト',
    labelEn: 'Activity test',
    pluralJa: '活動テスト',
    pluralEn: 'Activity tests',
    deploymentStatus: 'deployed',
    allowActivities: true,
    ...settings,
  });

beforeAll(async () => {
  A = await createTenantFixture(owner, `act-${run}-a`);
  B = await createTenantFixture(owner, `act-${run}-b`);
  const email = `reader@act-${run}-a.test`;
  const passwordHash = await hashPassword(TEST_PASSWORD);
  const row = await withTenant(owner, A.tenantId, (trx) =>
    trx
      .insertInto('users')
      .values({
        tenant_id: A.tenantId,
        email,
        last_name: 'reader',
        profile_id: A.profileIds.get('read_only')!,
        password_hash: passwordHash,
      })
      .returning('id')
      .executeTakeFirstOrThrow(),
  );
  readOnly = { id: row.id, email };
  api = await startApi();
  [admin, standard, reader, adminB] = await Promise.all([
    loginToken(api, A.admin.email),
    loginToken(api, A.standard.email),
    loginToken(api, email),
    loginToken(api, B.admin.email),
  ]);
});

beforeEach(async () => {
  await setEditActivities('standard_user', true);
  await setEditActivities('read_only', false);
});

afterAll(async () => {
  await api?.app.close();
  await owner.deleteFrom('tenants').where('slug', 'like', `act-${run}-%`).execute();
  await owner.destroy();
});

describe('ToDo', () => {
  it('creates, changes, completes, reopens and deletes', async () => {
    const account = await record('Account');
    const contact = await record('Contact');
    const created = await task({
      subject: '見積書を送る',
      dueDate: day(3),
      priority: 'high',
      relatedId: account.id,
      whoId: contact.id,
      assigneeId: A.standard.id,
      description: '一行目\n二行目',
    });
    expect(created).toMatchObject({
      kind: 'task',
      subject: '見積書を送る',
      dueDate: day(3),
      status: 'not_started',
      priority: 'high',
      completedAt: null,
      overdue: false,
      related: { id: account.id, name: account.name, objectApiName: 'Account' },
      who: { id: contact.id, objectApiName: 'Contact' },
      assignee: { id: A.standard.id },
      createdBy: { id: A.admin.id },
      canEdit: true,
      canComplete: true,
    });
    const changed = await patch(created.id, { subject: '更新', dueDate: null, whoId: null });
    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject({
      subject: '更新',
      dueDate: null,
      who: null,
      priority: 'high',
      related: { id: account.id },
    });

    const done = await complete(created.id, true);
    expect(done.body.status).toBe('completed');
    expect(done.body.completedAt).not.toBeNull();
    // Completing again keeps the first time.
    expect((await complete(created.id, true)).body.completedAt).toBe(done.body.completedAt);
    expect(await subjects('Account', account.id, 'past')).toEqual(['更新']);
    expect(await subjects('Account', account.id)).toEqual([]);

    expect((await complete(created.id, false)).body).toMatchObject({
      status: 'not_started',
      completedAt: null,
    });
    // The status field does the same as the checkbox.
    const viaStatus = await patch(created.id, { status: 'completed' });
    expect((viaStatus.body as TaskSummary).completedAt).not.toBeNull();

    expect((await remove(created.id)).status).toBe(204);
    expect((await get(created.id)).status).toBe(404);
  });

  it('validates the body, also of a change', async () => {
    const bad = await post({ kind: 'task', subject: '', dueDate: '2026-02-30' });
    expect(bad.status).toBe(400);
    expect(fieldErrors(bad.body).map((e) => [e.path, e.code])).toEqual([
      ['subject', 'FIELD_REQUIRED'],
      ['dueDate', 'FIELD_INVALID_DATE'],
    ]);
    const t = await task();
    const kind = await patch(t.id, { kind: 'event' });
    expect(fieldErrors(kind.body)[0]).toMatchObject({ path: 'kind', code: 'FIELD_NOT_EDITABLE' });
    expect(fieldErrors((await patch(t.id, { location: 'x' })).body)[0]).toMatchObject({
      path: 'location',
      code: 'FIELD_UNKNOWN',
    });
  });

  it('名前 must be a contact or lead; 関連先 a live record', async () => {
    const account = await record('Account');
    const lead = await record('Lead', { Company: 'x' });
    expect((await task({ whoId: lead.id })).who).toMatchObject({ objectApiName: 'Lead' });
    const who = await post({ kind: 'task', subject: 'x', whoId: account.id });
    expect(fieldErrors(who.body)[0]).toMatchObject({
      path: 'whoId',
      code: 'FIELD_INVALID_REFERENCE',
    });
    await ok('DELETE', `/records/Account/${account.id}`, {});
    const related = await post({ kind: 'task', subject: 'x', relatedId: account.id });
    expect(fieldErrors(related.body)[0]).toMatchObject({
      path: 'relatedId',
      code: 'FIELD_INVALID_REFERENCE',
    });
  });

  it('a deactivated user cannot be newly assigned, but stays on existing ToDos', async () => {
    const user = await ok<{ id: string }>('POST', '/users', {
      email: `gone-${++counter}@act-${run}-a.test`,
      lastName: 'Gone',
      profileId: A.profileIds.get('standard_user')!,
      password: TEST_PASSWORD,
    });
    const t = await task({ assigneeId: user.id });
    const other = await task();
    await ok('POST', `/users/${user.id}/deactivate`, {});

    const created = await post({ kind: 'task', subject: 'x', assigneeId: user.id });
    expect(created.status).toBe(400);
    expect(fieldErrors(created.body)[0]).toMatchObject({
      path: 'assigneeId',
      code: 'FIELD_ASSIGNEE_INACTIVE',
    });
    expect(fieldErrors((await patch(other.id, { assigneeId: user.id })).body)).toHaveLength(1);
    const kept = await patch(t.id, { subject: 'まだ変更できる', assigneeId: user.id });
    expect(kept.status).toBe(200);
    expect(kept.body.assignee).toMatchObject({ id: user.id, isActive: false });
    const foreign = await post({ kind: 'task', subject: 'x', assigneeId: B.admin.id });
    expect(fieldErrors(foreign.body)[0]!.code).toBe('FIELD_ASSIGNEE_INACTIVE');
  });
});

describe('行動', () => {
  it('must end after it starts; all-day events have dates only', async () => {
    const e = await event({
      location: '本社',
      start: '2027-01-10T09:00:00+09:00',
      end: '2027-01-10T10:00:00+09:00',
    });
    expect(e).toMatchObject({
      kind: 'event',
      allDay: false,
      start: '2027-01-10T00:00:00.000Z',
      end: '2027-01-10T01:00:00.000Z',
      location: '本社',
      canComplete: false,
    });
    // Only the end is sent: compared with the stored start.
    const bad = await patch(e.id, { end: '2027-01-10T09:00:00+09:00' });
    expect(fieldErrors(bad.body)).toMatchObject([
      { path: 'end', code: 'FIELD_END_NOT_AFTER_START' },
    ]);
    const mixed = await patch(e.id, { allDay: true });
    expect(fieldErrors(mixed.body).map((x) => x.code)).toEqual([
      'FIELD_INVALID_DATE',
      'FIELD_INVALID_DATE',
    ]);
    const allDay = await patch(e.id, { allDay: true, start: '2027-01-10', end: '2027-01-10' });
    expect(allDay.body).toMatchObject({ allDay: true, start: '2027-01-10', end: '2027-01-10' });
    const back = await patch(e.id, { allDay: false, start: instant(1), end: instant(2) });
    expect(back.body).toMatchObject({ allDay: false });
    expect((await complete(e.id, true)).status).toBe(404);
  });
});

describe('timeline', () => {
  it('upcoming: nearest first with overdue ToDos; past: newest first; pages never repeat', async () => {
    const { id } = await record('Account');
    const on = (body: Record<string, unknown>) => ({ relatedId: id, ...body });
    await task(on({ subject: 'no date' }));
    await task(on({ subject: 'overdue', dueDate: day(-3) }));
    await task(on({ subject: 'later', dueDate: day(9) }));
    await event(on({ subject: 'running', start: instant(-1), end: instant(1) }));
    await event(on({ subject: 'today all day', allDay: true, start: day(-1), end: day(0) }));
    await event(on({ subject: 'ended', start: instant(-50), end: instant(-49) }));
    await event(on({ subject: 'ended all day', allDay: true, start: day(-9), end: day(-8) }));
    await task(on({ subject: 'done', dueDate: day(5), status: 'completed' }));

    expect(await subjects('Account', id)).toEqual([
      'overdue',
      'today all day',
      'running',
      'later',
      'no date',
    ]);
    expect(await subjects('Account', id, 'past')).toEqual(['done', 'ended', 'ended all day']);

    for (const [section, expected] of [
      ['upcoming', await subjects('Account', id)],
      ['past', await subjects('Account', id, 'past')],
    ] as const) {
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const page: ActivityListResponse = (
          await timeline(
            'Account',
            id,
            `section=${section}&limit=2${cursor ? `&cursor=${cursor}` : ''}`,
          )
        ).body;
        expect(page.totalCount).toBe(expected.length);
        seen.push(...page.activities.map((a) => a.subject));
        cursor = page.nextCursor;
      } while (cursor);
      expect(seen).toEqual(expected);
    }
    expect((await timeline('Account', id, 'section=x')).status).toBe(400);
    expect((await timeline('Account', id, 'section=past&cursor=abc')).status).toBe(400);
  });
});

describe('roll-up to the account', () => {
  it("shows its contacts' activities once, follows Contact.Account, not other records", async () => {
    const [a1, a2] = [await record('Account'), await record('Account')];
    const contact = await record('Contact', { Account: a1.id });
    const deal = await record('Opportunity', { Account: a1.id, CloseDate: day(30) });
    await task({ subject: 'who', dueDate: day(1), whoId: contact.id });
    await task({ subject: 'related', dueDate: day(2), relatedId: contact.id });
    await task({ subject: 'both', dueDate: day(3), relatedId: a1.id, whoId: contact.id });
    await event({
      subject: 'deal with contact',
      start: instant(200),
      end: instant(201),
      relatedId: deal.id,
      whoId: contact.id,
    });
    await task({ subject: 'deal only', dueDate: day(20), relatedId: deal.id });

    const expected = ['who', 'related', 'both', 'deal with contact'];
    expect(await subjects('Account', a1.id)).toEqual(expected);
    expect(await subjects('Contact', contact.id)).toEqual(expected);
    expect(await subjects('Account', a2.id)).toEqual([]);

    await ok('PATCH', `/records/Contact/${contact.id}`, { data: { Account: a2.id } });
    expect(await subjects('Account', a1.id)).toEqual(['both']);
    expect(await subjects('Account', a2.id)).toEqual(expected);
  });

  it('needs read on Contact and the field Contact.Account', async () => {
    const account = await record('Account');
    const contact = await record('Contact', { Account: account.id });
    await task({ subject: 'who', whoId: contact.id });
    const own = await task({ subject: 'own', relatedId: account.id, whoId: contact.id });
    expect(await subjects('Account', account.id, 'upcoming', standard)).toEqual(['who', 'own']);

    const contactObject = A.objectIds.get('Contact')!;
    const field = await owner
      .selectFrom('field_definitions')
      .select('id')
      .where('object_id', '=', contactObject)
      .where('api_name', '=', 'Account')
      .executeTakeFirstOrThrow();
    const setVisible = (visible: boolean) =>
      owner
        .updateTable('field_permissions')
        .set({ visible, read_only: false })
        .where('field_id', '=', field.id)
        .where('profile_id', '=', A.profileIds.get('standard_user')!)
        .execute();
    await setVisible(false);
    try {
      expect(await subjects('Account', account.id, 'upcoming', standard)).toEqual(['own']);
    } finally {
      await setVisible(true);
    }

    await setAccess('standard_user', contactObject, {
      can_read: false,
      can_create: false,
      can_edit: false,
    });
    try {
      expect(await subjects('Account', account.id, 'upcoming', standard)).toEqual(['own']);
      // The 名前 of a visible activity is not shown either.
      expect((await get(own.id, standard)).body.who).toBeNull();
      // A change that does not send whoId keeps it.
      expect((await patch(own.id, { subject: 'own' }, standard)).status).toBe(200);
      expect((await get(own.id)).body.who).toMatchObject({ id: contact.id });
    } finally {
      await setAccess('standard_user', contactObject, {
        can_read: true,
        can_create: true,
        can_edit: true,
      });
    }
  });
});

describe('permissions', () => {
  it('活動の編集: defaults, shown to the user, changed on the profile', async () => {
    const profiles = await ok<ProfileSummary[]>('GET', '/profiles', undefined);
    expect(Object.fromEntries(profiles.map((p) => [p.apiName, p.editActivities]))).toEqual({
      system_administrator: true,
      standard_user: true,
      read_only: false,
    });
    const me = async (token: string) =>
      (await call<AuthMe>(api, '/auth/me', { token })).body.profile.editActivities;
    expect([await me(admin), await me(standard), await me(reader)]).toEqual([true, true, false]);

    const path = `/profiles/${A.profileIds.get('read_only')!}/object-permissions`;
    const saved = await ok<ProfileObjectPermissions>('PUT', path, {
      permissions: [],
      editActivities: true,
    });
    expect(saved.profile.editActivities).toBe(true);
    expect(await me(reader)).toBe(true);
    // Left out: unchanged.
    const again = await ok<ProfileObjectPermissions>('PUT', path, { permissions: [] });
    expect(again.profile.editActivities).toBe(true);
    const adminPath = `/profiles/${A.profileIds.get('system_administrator')!}/object-permissions`;
    const refused = await call(api, adminPath, {
      method: 'PUT',
      token: admin,
      body: { permissions: [], editActivities: false },
    });
    expect(refused.status).toBe(409);
  });

  it('create: the permission and read access to the 関連先', async () => {
    const account = await record('Account');
    const body = { kind: 'task', subject: 'x', relatedId: account.id };
    expect((await post(body, reader)).body.code).toBe('ACTIVITY_EDIT_DENIED');
    expect((await post({ kind: 'task', subject: 'x' }, reader)).status).toBe(403);
    // Read access is enough with the permission.
    await setEditActivities('read_only', true);
    expect((await post(body, reader)).status).toBe(201);
    await setEditActivities('standard_user', false);
    expect((await post(body, standard)).status).toBe(403);
  });

  it('change and delete: assignee, creator, admin or edit on the 関連先', async () => {
    await setEditActivities('read_only', true); // reads every object, edits none
    const account = await record('Account');
    const others = await task({ relatedId: account.id });
    expect((await get(others.id, reader)).body).toMatchObject({
      canEdit: false,
      canComplete: false,
    });
    expect((await patch(others.id, { subject: 'x' }, reader)).status).toBe(403);
    expect((await complete(others.id, true, reader)).status).toBe(403);
    expect((await remove(others.id, reader)).status).toBe(403);
    // Edit on Account: neither assignee nor creator.
    expect((await patch(others.id, { subject: 'x' }, standard)).status).toBe(200);

    const assigned = await task({ relatedId: account.id, assigneeId: readOnly.id });
    expect((await patch(assigned.id, { subject: 'x' }, reader)).status).toBe(200);
    const created = await task({ relatedId: account.id, assigneeId: A.admin.id }, reader);
    expect((await remove(created.id, reader)).status).toBe(204);
    // Without 活動の編集 not even with edit on the record.
    await setEditActivities('standard_user', false);
    expect((await patch(others.id, { subject: 'x' }, standard)).status).toBe(403);
  });

  it('the assignee completes and reopens their ToDo without the permission', async () => {
    const account = await record('Account');
    const mine = await task({ relatedId: account.id, assigneeId: readOnly.id });
    expect((await get(mine.id, reader)).body).toMatchObject({ canEdit: false, canComplete: true });
    expect((await complete(mine.id, true, reader)).body.status).toBe('completed');
    expect((await complete(mine.id, false, reader)).body.status).toBe('not_started');
    expect((await patch(mine.id, { status: 'completed' }, reader)).status).toBe(403);
    expect((await remove(mine.id, reader)).status).toBe(403);
  });

  it('visibility follows the related record; private ToDos are for assignee, creator, admin', async () => {
    const object = await createObject();
    const rec = await record(object.apiName);
    const t = await task({ relatedId: rec.id });
    expect((await get(t.id, standard)).status).toBe(200);
    await setAccess('standard_user', object.id, {
      can_read: false,
      can_create: false,
      can_edit: false,
    });
    expect((await get(t.id, standard)).status).toBe(404);
    expect((await patch(t.id, { subject: 'x' }, standard)).status).toBe(404);
    expect((await timeline(object.apiName, rec.id, 'section=upcoming', standard)).status).toBe(403);
    const create = await post({ kind: 'task', subject: 'x', relatedId: rec.id }, standard);
    expect(fieldErrors(create.body)[0]!.code).toBe('FIELD_INVALID_REFERENCE');
    // Nobody can be assigned something they would not see.
    const assign = await patch(t.id, { assigneeId: A.standard.id });
    expect(fieldErrors(assign.body)[0]).toMatchObject({
      path: 'assigneeId',
      code: 'FIELD_ASSIGNEE_NO_ACCESS',
    });

    const own = await task({}, standard);
    expect((await get(own.id, standard)).status).toBe(200);
    expect((await get(own.id, reader)).status).toBe(404);
    expect((await get(own.id)).status).toBe(200);
    const given = await task({ assigneeId: readOnly.id }, standard);
    expect((await get(given.id, reader)).status).toBe(200);
  });

  it('In Development objects: admins only', async () => {
    const object = await createObject({ deploymentStatus: 'in_development' });
    const rec = await record(object.apiName);
    const t = await task({ relatedId: rec.id });
    expect((await get(t.id)).status).toBe(200);
    expect((await get(t.id, standard)).status).toBe(404);
    expect((await timeline(object.apiName, rec.id, 'section=upcoming', standard)).status).toBe(404);
  });
});

describe('Allow Activities', () => {
  it('off: 404, not listed or offered anywhere; on again: everything is back', async () => {
    const object = await createObject();
    const rec = await record(object.apiName);
    const t = await task({ subject: `off-${run}`, relatedId: rec.id });
    const offered = async () =>
      (await ok<ActivityRelatedObject[]>('GET', '/activities/related-objects', undefined)).some(
        (o) => o.apiName === object.apiName,
      );
    const listed = async () => (await myTasks()).tasks.some((x) => x.id === t.id);
    const flag = async () =>
      (await ok<RecordObjectDescribe>('GET', `/records/${object.apiName}/describe`, undefined))
        .allowActivities;
    expect([await offered(), await listed(), await flag()]).toEqual([true, true, true]);

    const set = (allowActivities: boolean) =>
      ok('PATCH', `/metadata/objects/${object.apiName}`, { allowActivities });
    await set(false);
    expect([await offered(), await listed(), await flag()]).toEqual([false, false, false]);
    expect((await timeline(object.apiName, rec.id, 'section=upcoming')).status).toBe(404);
    expect((await get(t.id)).status).toBe(404);
    expect((await complete(t.id, true)).status).toBe(404);
    const create = await post({ kind: 'task', subject: 'x', relatedId: rec.id });
    expect(fieldErrors(create.body)[0]!.code).toBe('FIELD_INVALID_REFERENCE');

    await set(true);
    expect([await offered(), await listed()]).toEqual([true, true]);
    expect(await subjects(object.apiName, rec.id)).toEqual([`off-${run}`]);
  });

  it('a deleted record hides its activities; deleting the object deletes them', async () => {
    const object = await createObject();
    const [r1, r2] = [await record(object.apiName), await record(object.apiName)];
    const [t1, t2] = [await task({ relatedId: r1.id }), await task({ relatedId: r2.id })];
    await ok('DELETE', `/records/${object.apiName}/${r1.id}`, {});
    expect((await get(t1.id)).status).toBe(404);
    expect((await myTasks()).tasks.map((x) => x.id)).not.toContain(t1.id);
    const stored = () =>
      owner.selectFrom('activities').select('id').where('id', 'in', [t1.id, t2.id]).execute();
    expect(await stored()).toHaveLength(2);
    await ok('DELETE', `/metadata/objects/${object.apiName}`, {});
    expect(await stored()).toHaveLength(0);
  });
});

describe('自分の ToDo', () => {
  it("lists only the caller's open ToDos, earliest first", async () => {
    const create = (subject: string, dueDate: string | null, more = {}) =>
      task({ subject, dueDate, assigneeId: readOnly.id, ...more });
    const before = (await myTasks(reader)).tasks.map((t) => t.id);
    for (const id of before) await remove(id);
    await create('none', null);
    await create('later', day(4));
    await create('late', day(-1));
    await create('now', day(0));
    await create('done', day(0), { status: 'completed' });
    await task({ subject: 'not mine', dueDate: day(0) });
    await event({ assigneeId: readOnly.id });
    const mine = await myTasks(reader);
    expect(mine.today).toBe(tenantToday());
    expect(mine.totalCount).toBe(4);
    expect(mine.tasks.map((t) => [t.subject, t.overdue])).toEqual([
      ['late', true],
      ['now', false],
      ['later', false],
      ['none', false],
    ]);
  });
});

describe('tenant isolation', () => {
  it('another tenant neither sees, changes nor refers to them', async () => {
    const account = await record('Account');
    const t = await task({ relatedId: account.id });
    expect((await get(t.id, adminB)).status).toBe(404);
    expect((await patch(t.id, { subject: 'x' }, adminB)).status).toBe(404);
    expect((await complete(t.id, true, adminB)).status).toBe(404);
    expect((await remove(t.id, adminB)).status).toBe(404);
    expect((await timeline('Account', account.id, 'section=upcoming', adminB)).status).toBe(404);
    expect((await myTasks(adminB)).totalCount).toBe(0);
    const create = await post({ kind: 'task', subject: 'x', relatedId: account.id }, adminB);
    expect(fieldErrors(create.body)[0]!.code).toBe('FIELD_INVALID_REFERENCE');
    expect((await get(t.id)).body.subject).toBe(t.subject);
  });
});
