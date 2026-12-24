import type { APIRequestContext, Page } from '@playwright/test';
import { ADMIN, expect, test } from './support/fixtures';

// System fields (Milestone 6-B): 所有者 on the record page and in the form,
// 「所有者の変更」, the 作成者 / 最終更新者 footer, master-detail owners, deactivated owners.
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

async function post<T>(request: APIRequestContext, path: string, data: unknown): Promise<T> {
  const res = await request.post(`/api${path}`, { headers: JSON_HEADERS, data });
  expect(res.ok(), `POST ${path}: ${await res.text()}`).toBe(true);
  return (await res.json()) as T;
}

const ownerCell = (page: Page) =>
  page.getByTestId('record-details').locator('[data-field="OwnerId"] dd');
const changeButton = (page: Page) =>
  page.getByRole('button', { name: '所有者の変更', exact: true });

async function openRecord(page: Page, object: string, id: string, locale = 'ja') {
  await page.goto(`/${locale}/o/${object}/${id}`);
  await expect(page.getByTestId('record-name')).toBeVisible(NAVIGATION);
}

test('所有者: read-only in the form, changed with 「所有者の変更」, details follow, (無効)', async ({
  page,
  browser,
  cleanup,
}) => {
  const suffix = Date.now().toString(36);
  await logIn(page, ADMIN);
  const { request } = page;

  // Own user: seeded users are never deactivated.
  const profiles = (await (await request.get('/api/profiles')).json()) as {
    id: string;
    apiName: string;
  }[];
  const lastName = `所有${suffix}`;
  const user = await post<{ id: string }>(request, '/users', {
    email: `e2e-owner-${suffix}@example.co.jp`,
    lastName,
    firstName: '次郎',
    profileId: profiles.find((p) => p.apiName === 'standard_user')!.id,
    password: 'demo1234',
  });
  const fullName = `${lastName} 次郎`;

  const object = async (key: string, label: string) => {
    cleanup.object(`E2E_${key}_${suffix}__c`);
    return post<{ id: string; apiName: string }>(request, '/metadata/objects', {
      apiName: `E2E_${key}_${suffix}`,
      labelJa: label,
      labelEn: key,
      pluralJa: label,
      pluralEn: key,
      deploymentStatus: 'deployed',
    });
  };
  const master = await object('OwnerM', '親');
  const child = await object('OwnerD', '子');
  await post(request, `/metadata/objects/${child.apiName}/fields`, {
    apiName: 'Master',
    labelJa: '主',
    labelEn: 'Master',
    type: 'master_detail',
    settings: { related_object_id: master.id },
  });

  // Create form: the current user, not editable.
  await page.goto(`/ja/o/${master.apiName}`);
  await page.getByRole('button', { name: '新規', exact: true }).click(NAVIGATION);
  const form = page.getByTestId('record-form');
  const ownerInput = form.getByTestId('form-field-OwnerId').locator('input');
  await expect(ownerInput).toBeDisabled();
  const me = await ownerInput.inputValue();
  expect(me).not.toBe('');
  await form.getByTestId('form-field-Name').locator('input').fill(`親レコード ${suffix}`);
  await form.getByRole('button', { name: '保存', exact: true }).click();
  // Saving a new record opens it.
  await expect(page.getByTestId('record-name')).toHaveText(`親レコード ${suffix}`, NAVIGATION);
  const masterId = page.url().split('/').at(-1)!;
  await expect(ownerCell(page)).toHaveText(me);

  // Footer: name and date-time.
  const footer = page.getByTestId('record-footer');
  await expect(footer).toContainText('作成者');
  await expect(footer).toContainText('最終更新者');
  await expect(footer).toContainText(/\d{4}\/\d{1,2}\/\d{1,2} \d{1,2}:\d{2}/);

  const detail = await post<{ id: string }>(request, `/records/${child.apiName}`, {
    data: { Name: '子レコード', Master__c: masterId },
  });

  // 所有者の変更
  await changeButton(page).click();
  const dialog = page.getByTestId('change-owner');
  await expect(dialog.getByRole('button', { name: '保存' })).toBeDisabled();
  await dialog.getByRole('combobox').fill(`${lastName}次郎`);
  const option = dialog.getByRole('option');
  await expect(option).toHaveCount(1);
  await expect(option).toContainText(fullName);
  await expect(option).toContainText(`e2e-owner-${suffix}`);
  await option.click();
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(ownerCell(page)).toHaveText(fullName);

  // The edit form still only shows it.
  await page.getByRole('button', { name: '編集', exact: true }).first().click();
  await expect(ownerInput).toHaveValue(fullName);
  await expect(ownerInput).toBeDisabled();
  await form.getByRole('button', { name: 'キャンセル' }).click();

  // The detail record followed and has no button.
  await openRecord(page, child.apiName, detail.id);
  await expect(ownerCell(page)).toHaveText(fullName);
  await expect(page.getByRole('button', { name: '編集', exact: true }).first()).toBeVisible();
  await expect(changeButton(page)).toHaveCount(0);

  // Deactivated: still shown, marked, and no longer offered.
  await post(request, `/users/${user.id}/deactivate`, {});
  await openRecord(page, master.apiName, masterId);
  await expect(ownerCell(page)).toHaveText(`${fullName} (無効)`);
  await changeButton(page).click();
  await dialog.getByRole('combobox').fill(lastName);
  await expect(dialog.getByText('該当するユーザーがいません。')).toBeVisible();
  await openRecord(page, master.apiName, masterId, 'en');
  await expect(ownerCell(page)).toHaveText(`次郎 ${lastName} (Inactive)`);
  await expect(page.getByRole('button', { name: 'Change Owner' })).toBeVisible();

  // Read Only: no button.
  const context = await browser.newContext();
  const reader = await context.newPage();
  await logIn(reader, READ_ONLY);
  await openRecord(reader, master.apiName, masterId);
  await expect(ownerCell(reader)).toContainText(fullName);
  await expect(changeButton(reader)).toHaveCount(0);
  await context.close();

  // Object Manager lists it as a standard field.
  await page.goto(`/ja/setup/objects/${master.apiName}/fields/OwnerId`);
  await expect(page.getByTestId('field-detail-relatedTo')).toContainText('ユーザー', NAVIGATION);
  await expect(page.getByTestId('field-detail-kind')).toContainText('標準');
});
