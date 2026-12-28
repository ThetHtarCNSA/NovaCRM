import type { APIRequestContext, Browser, Page } from '@playwright/test';
import type { ProfileObjectPermissions, ProfileSummary } from '@novacrm/shared';
import { ADMIN, type Cleanup, expect, test } from './support/fixtures';

// Activities (Milestone 6-D): the panel of the record page (ToDo / 行動 / メモ, timeline),
// the roll-up to the account, 自分の ToDo on the home page, 活動の編集, Allow Activities.
/** The first visit of a page can be slow while `next dev` compiles it. */
const NAVIGATION = { timeout: 20_000 };
const READ_ONLY = { email: 'readonly@example.co.jp', password: 'demo1234' };
const JSON_HEADERS = { 'content-type': 'application/json' };

test.describe.configure({ timeout: 150_000 });

async function logIn(page: Page, user: { email: string; password: string }) {
  await page.goto('/ja/login');
  await page.getByLabel('メールアドレス').fill(user.email);
  await page.getByLabel('パスワード').fill(user.password);
  await page.getByRole('button', { name: 'ログイン' }).click();
  await expect(page).toHaveURL(/\/ja\/home$/, NAVIGATION);
}

async function pageAs(browser: Browser, user: { email: string; password: string }) {
  const context = await browser.newContext({ timezoneId: 'Asia/Tokyo' });
  const page = await context.newPage();
  await logIn(page, user);
  return page;
}

async function send<T>(
  request: APIRequestContext,
  method: 'POST' | 'PATCH' | 'PUT',
  path: string,
  data: unknown,
): Promise<T> {
  const res = await request.fetch(`/api${path}`, { method, headers: JSON_HEADERS, data });
  expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBe(true);
  return (await res.json()) as T;
}

async function record(page: Page, cleanup: Cleanup, object: string, data: object) {
  const created = await send<{ id: string; name: string }>(
    page.request,
    'POST',
    `/records/${object}`,
    { data },
  );
  cleanup.record(object, created.id);
  return created;
}

async function openRecord(page: Page, object: string, r: { id: string; name: string }) {
  await page.goto(`/ja/o/${object}/${r.id}`);
  await expect(page.getByTestId('record-name')).toHaveText(r.name, NAVIGATION);
}

/** "YYYY-MM-DD" in Tokyo, `offset` days from today. */
const day = (offset: number) =>
  new Date(Date.now() + 9 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);

const panel = (page: Page) => page.getByTestId('activity-panel');
const section = (page: Page, name: 'upcoming' | 'past') =>
  panel(page).getByTestId(`activities-${name}`);
const item = (page: Page, subject: string) =>
  page.getByTestId('activity-item').filter({ hasText: subject });

test('取引先責任者: ToDo, 行動 and メモ; the ToDo and event also on the account', async ({
  page,
  cleanup,
}) => {
  const suffix = Date.now().toString(36);
  await logIn(page, ADMIN);
  const account = await record(page, cleanup, 'Account', { Name: `E2E活動 ${suffix}` });
  const contact = await record(page, cleanup, 'Contact', {
    Name: `E2E担当 ${suffix}`,
    Account: account.id,
  });
  await openRecord(page, 'Contact', contact);
  await expect(panel(page).getByRole('tab')).toHaveText(['ToDo', '行動', 'メモ']);
  await expect(section(page, 'upcoming')).toContainText('今後の活動はありません');

  // ToDo: blank subject refused, then created overdue with the contact as 名前.
  const taskForm = page.getByTestId('activity-form-task');
  await taskForm.getByRole('button', { name: '追加', exact: true }).click();
  await expect(taskForm.getByRole('alert')).toHaveText('必須項目です。');
  await taskForm.getByLabel('件名').fill('見積書を送る');
  await taskForm.getByLabel('期日').fill(day(-1));
  await taskForm.getByRole('button', { name: 'その他の項目' }).click();
  await expect(taskForm.getByTestId('activity-field-whoId').locator('input')).toHaveValue(
    contact.name,
  );
  await taskForm.getByLabel('優先度').selectOption({ label: '高' });
  await taskForm.getByRole('button', { name: '追加', exact: true }).click();
  await expect(page.getByTestId('activity-status')).toHaveText('「見積書を送る」を追加しました');
  await expect(section(page, 'upcoming').getByRole('heading')).toHaveText('今後の活動 (1)');
  await expect(item(page, '見積書を送る')).toContainText('期限切れ');
  await expect(item(page, '見積書を送る')).toContainText('優先度: 高');
  await expect(taskForm.getByLabel('件名')).toHaveValue('');

  // 行動: the end must be after the start; 終日 has dates only.
  await panel(page).getByRole('tab', { name: '行動' }).click();
  const eventForm = page.getByTestId('activity-form-event');
  await eventForm.getByLabel('件名').fill('訪問');
  await eventForm.getByLabel('開始日時').fill(`${day(3)}T10:00`);
  await expect(eventForm.getByLabel('終了日時')).toHaveValue(`${day(3)}T11:00`);
  await eventForm.getByLabel('終了日時').fill(`${day(3)}T10:00`);
  await eventForm.getByRole('button', { name: '追加', exact: true }).click();
  await expect(eventForm.getByRole('alert')).toHaveText('終了日時は開始日時より後にしてください。');
  await eventForm.getByLabel('終日').check();
  await expect(eventForm.getByLabel('開始日')).toHaveValue(day(3));
  await eventForm.getByRole('button', { name: '追加', exact: true }).click();
  await expect(item(page, '訪問')).toContainText('（終日）');

  // メモ: the same notes as before, now in the panel; the section below has the files.
  await panel(page).getByRole('tab', { name: 'メモ' }).click();
  await panel(page).getByLabel('メモのタイトル').fill('電話メモ');
  await panel(page).getByRole('button', { name: 'メモを追加' }).click();
  await expect(panel(page).getByTestId('note-row')).toContainText('電話メモ');
  await expect(section(page, 'upcoming')).toBeHidden();
  await expect(page.getByTestId('notes-attachments').getByRole('heading')).toHaveText(
    '添付ファイル (0)',
  );

  // The account shows them, not the note; completing moves the ToDo to the past.
  await openRecord(page, 'Account', account);
  await expect(section(page, 'upcoming').getByTestId('activity-subject')).toHaveText([
    '見積書を送る',
    '訪問',
  ]);
  await expect(item(page, '見積書を送る').getByRole('link', { name: contact.name })).toBeVisible();
  await page.getByRole('checkbox', { name: '「見積書を送る」を完了にする' }).click();
  await expect(section(page, 'past').getByTestId('activity-subject')).toHaveText(['見積書を送る']);
  await expect(section(page, 'upcoming').getByRole('heading')).toHaveText('今後の活動 (1)');

  // Edit and delete.
  await page.getByRole('button', { name: '「訪問」を編集' }).click();
  const dialog = page.getByRole('dialog', { name: '行動の編集' });
  await expect(dialog.getByRole('button', { name: '保存' })).toBeDisabled();
  await dialog.getByLabel('件名').fill('再訪問');
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(page.getByTestId('activity-status')).toHaveText('「再訪問」を保存しました');
  await page.getByRole('button', { name: '「再訪問」を削除' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '削除' }).click();
  await expect(page.getByTestId('activity-status')).toHaveText('「再訪問」を削除しました');
  await expect(item(page, '再訪問')).toHaveCount(0);
});

test('ホーム: 自分の ToDo by due date, add, complete, undo', async ({ page, cleanup }) => {
  const suffix = Date.now().toString(36);
  await logIn(page, ADMIN);
  // Own user: the seeded users' lists are shared by parallel tests.
  const profiles = (await (await page.request.get('/api/profiles')).json()) as ProfileSummary[];
  const user = { email: `e2e-todo-${suffix}@example.co.jp`, password: 'demo1234' };
  const { id: userId } = await send<{ id: string }>(page.request, 'POST', '/users', {
    ...user,
    lastName: `活動${suffix}`,
    profileId: profiles.find((p) => p.apiName === 'standard_user')!.id,
  });
  for (const [subject, dueDate] of [
    ['遅れている', day(-2)],
    ['今日やる', day(0)],
  ] as const) {
    const task = await send<{ id: string }>(page.request, 'POST', '/activities', {
      kind: 'task',
      subject,
      dueDate,
      assigneeId: userId,
    });
    cleanup.delete(`/activities/${task.id}`);
  }
  await page.context().clearCookies();
  await logIn(page, user);
  const tasks = page.getByTestId('my-tasks');
  await expect(tasks.getByRole('heading', { level: 2 })).toHaveText('自分の ToDo (2)');
  const overdue = page.getByTestId('my-tasks-overdue');
  await expect(overdue).toContainText('遅れている');
  await expect(overdue.getByText(/期限切れ$/).last()).toHaveCSS('color', 'rgb(186, 5, 23)');
  await expect(page.getByTestId('my-tasks-today')).toContainText('今日やる');

  await tasks.getByLabel('件名').fill('来週やる');
  await tasks.getByLabel('期日').fill(day(7));
  await tasks.getByRole('button', { name: '追加', exact: true }).click();
  await expect(page.getByTestId('my-tasks-upcoming')).toContainText('来週やる');

  await page.getByRole('checkbox', { name: '「遅れている」を完了にする' }).click();
  await expect(tasks.getByRole('heading', { level: 2 })).toHaveText('自分の ToDo (2)');
  await page.getByRole('checkbox', { name: '「遅れている」を未完了に戻す' }).click();
  await expect(tasks.getByRole('heading', { level: 2 })).toHaveText('自分の ToDo (3)');
  await page.getByRole('checkbox', { name: '「遅れている」を完了にする' }).click();
  await expect(page.getByTestId('my-tasks-status')).toHaveText('「遅れている」を完了にしました');
  await page.reload();
  await expect(tasks.getByRole('heading', { level: 2 })).toHaveText('自分の ToDo (2)', NAVIGATION);
  await expect(overdue).toHaveCount(0);
  await page.getByRole('button', { name: '「来週やる」を削除' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '削除' }).click();
  await expect(tasks.getByRole('heading', { level: 2 })).toHaveText('自分の ToDo (1)');
});

test('活動の編集: Read Only completes an own ToDo only, until an admin ticks it; Allow Activities off', async ({
  page,
  browser,
  cleanup,
}) => {
  const suffix = Date.now().toString(36);
  await logIn(page, ADMIN);
  const { request } = page;
  const users = (await (await request.get('/api/users')).json()) as {
    id: string;
    email: string;
  }[];
  const readerId = users.find((u) => u.email === READ_ONLY.email)!.id;
  cleanup.object(`E2E_Act_${suffix}__c`);
  const { apiName } = await send<{ apiName: string }>(request, 'POST', '/metadata/objects', {
    apiName: `E2E_Act_${suffix}`,
    labelJa: '活動対象',
    labelEn: 'Activity target',
    pluralJa: '活動対象',
    pluralEn: 'Activity targets',
    deploymentStatus: 'deployed',
    allowActivities: true,
  });
  const target = await record(page, cleanup, apiName, { Name: `対象 ${suffix}` });
  for (const [subject, assigneeId] of [
    ['任された', readerId],
    ['他の人の', undefined],
  ] as const) {
    await send(request, 'POST', '/activities', {
      kind: 'task',
      subject,
      relatedId: target.id,
      assigneeId,
    });
  }

  const reader = await pageAs(browser, READ_ONLY);
  await expect(reader.getByTestId('my-tasks')).toContainText('任された');
  await expect(reader.getByTestId('my-tasks').getByRole('button')).toHaveCount(0);
  await openRecord(reader, apiName, target);
  // No notes on this object, no quick create: one tab with the timeline.
  await expect(panel(reader).getByRole('tab')).toHaveText(['活動']);
  await expect(panel(reader).getByRole('button')).toHaveCount(0);
  await expect(item(reader, '他の人の').getByRole('checkbox')).toBeDisabled();
  await item(reader, '任された').getByRole('checkbox').click();
  await expect(section(reader, 'past')).toContainText('任された');

  // ロールと権限: tick it for 参照のみ.
  const profiles = (await (await request.get('/api/profiles')).json()) as ProfileSummary[];
  const profile = profiles.find((p) => p.apiName === 'read_only')!;
  const path = `/profiles/${profile.id}/object-permissions`;
  cleanup.restore(path, { permissions: [], editActivities: false }, 'PUT');
  await page.goto('/ja/setup/permissions');
  const box = page.getByRole('checkbox', { name: '活動の編集' });
  await expect(box).toBeChecked(NAVIGATION);
  await page.getByLabel('プロファイル').click();
  await page.getByRole('option', { name: 'システム管理者' }).click();
  await expect(box).toBeDisabled();
  await expect(box).toBeChecked();
  await page.getByLabel('プロファイル').click();
  await page.getByRole('option', { name: '参照のみ' }).click();
  await expect(box).toBeEnabled();
  await expect(box).not.toBeChecked();
  await box.click();
  await page.getByRole('button', { name: '保存' }).click();
  await expect(page.getByTestId('setup-status')).toHaveText('権限を保存しました');
  const saved = (await (await request.get(`/api${path}`)).json()) as ProfileObjectPermissions;
  expect(saved.profile.editActivities).toBe(true);

  await reader.reload();
  await expect(panel(reader).getByRole('tab')).toHaveText(['ToDo', '行動'], NAVIGATION);
  const form = reader.getByTestId('activity-form-task');
  await form.getByLabel('件名').fill('自分で追加');
  await form.getByRole('button', { name: '追加', exact: true }).click();
  await expect(item(reader, '自分で追加').getByRole('button', { name: /を編集/ })).toBeVisible();
  await expect(item(reader, '他の人の').getByRole('button')).toHaveCount(0);

  // Allow Activities off: no panel, nothing on the home page.
  await send(request, 'PATCH', `/metadata/objects/${apiName}`, { allowActivities: false });
  await openRecord(reader, apiName, target);
  await expect(panel(reader)).toHaveCount(0);
  await reader.goto('/ja/home');
  await expect(reader.getByTestId('my-tasks')).toBeVisible(NAVIGATION);
  await expect(reader.getByText('自分で追加')).toHaveCount(0);
  await reader.context().close();
});
